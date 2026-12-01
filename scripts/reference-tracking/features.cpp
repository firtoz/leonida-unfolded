#if __has_include(<opencv2/features.hpp>)
#include <opencv2/features.hpp>
#endif
#include <opencv2/imgproc.hpp>
#if __has_include(<opencv2/video/tracking.hpp>)
#include <opencv2/video/tracking.hpp>
#else
#include <opencv2/video.hpp>
#endif
#include <algorithm>
#include <array>
#include <cmath>
#include <fstream>
#include <iostream>
#include <string_view>
#include <stdexcept>
#include <vector>

namespace {
constexpr int maxFeatures = 360;
constexpr int reseedInterval = 4;
constexpr double roundTripPixels = 0.9;
constexpr double patchError = 28;
constexpr int threads = 2;

int run(int argc, char **argv) {
  if (argc < 3) throw std::runtime_error("Expected width and height");
  const bool seeded = argc >= 5 && std::string_view(argv[3]) == "--seeds";
  const int firstMask = seeded ? 5 : 3;
  if ((argc - firstMask) % 4 != 0)
    throw std::runtime_error("Expected optional --seeds TSV and exclusion rectangles");
  int width = std::stoi(argv[1]), height = std::stoi(argv[2]);
  if (width < 80 || height < 80 || width > 3840 || height > 2160) {
    throw std::runtime_error("Invalid analysis dimensions");
  }
  cv::setNumThreads(threads);
  cv::Mat mask(height, width, CV_8U, cv::Scalar(255));
  for (int i = firstMask; i < argc; i += 4) {
    std::array<int, 4> rect{};
    for (int j = 0; j < 4; ++j) rect[j] = std::stoi(argv[i + j]);
    mask(cv::Rect(rect[0], rect[1], rect[2], rect[3])).setTo(0);
  }

  cv::Mat previous, image(height, width, CV_8U), difference;
  std::vector<cv::Point2f> points;
  std::vector<int> ids;
  if (seeded) {
    std::ifstream input(argv[4]);
    int id;
    float x, y;
    while (input >> id >> x >> y) {
      if (id != static_cast<int>(ids.size()) || !std::isfinite(x) || !std::isfinite(y) ||
          x < 0 || x >= width || y < 0 || y >= height || points.size() >= maxFeatures)
        throw std::runtime_error("Invalid landmark seed");
      points.emplace_back(x, y);
      ids.push_back(id);
    }
    if (points.empty() || !input.eof()) throw std::runtime_error("Could not read landmark seeds");
  }
  int frame = 0, nextId = 0;
  const auto frameBytes = static_cast<std::streamsize>(image.total());
  while (std::cin.read(reinterpret_cast<char *>(image.data), frameBytes)) {
    std::vector<cv::Point2f> kept;
    std::vector<int> keptIds;
    double change = 0;
    if (!previous.empty()) {
      cv::absdiff(previous, image, difference);
      change = cv::mean(difference, mask)[0];
    }
    if (!previous.empty() && !points.empty()) {
      std::vector<cv::Point2f> next, back;
      std::vector<unsigned char> found, returned;
      std::vector<float> error, backError;
      cv::calcOpticalFlowPyrLK(previous, image, points, next, found, error);
      cv::calcOpticalFlowPyrLK(image, previous, next, back, returned, backError);
      for (size_t i = 0; i < points.size(); ++i) {
        if (!found[i] || !returned[i] || error[i] > patchError ||
            cv::norm(back[i] - points[i]) > roundTripPixels) continue;
        int x = cvRound(next[i].x), y = cvRound(next[i].y);
        if (x < 0 || x >= width || y < 0 || y >= height || !mask.at<unsigned char>(y, x)) continue;
        kept.push_back(next[i]);
        keptIds.push_back(ids[i]);
      }
    }
    if (seeded && frame == 0) {
      kept = points;
      keptIds = ids;
    }
    const auto carried = kept.size();
    // A large image change alone can be a quick pan. Require lost tracks too.
    const size_t minimumCarried = seeded ? std::max<size_t>(2, points.size() / 3)
                                         : std::max<size_t>(12, points.size() / 10);
    const bool discontinuity = change > 25 && carried < minimumCarried;
    if (discontinuity) {
      kept.clear();
      keptIds.clear();
    }
    if (!seeded && (frame % reseedInterval == 0 || kept.size() < maxFeatures / 3)) {
      auto search = mask.clone();
      for (auto point : kept) cv::circle(search, point, 8, cv::Scalar(0), -1);
      std::vector<cv::Point2f> fresh;
      if (kept.size() < maxFeatures) {
        cv::goodFeaturesToTrack(image, fresh, maxFeatures - static_cast<int>(kept.size()),
                                .012, 7, search, 5);
      }
      for (auto point : fresh) {
        kept.push_back(point);
        keptIds.push_back(nextId++);
      }
    }
    std::cout << frame << ' ' << carried << ' ' << change << ' ' << discontinuity;
    for (size_t i = 0; i < kept.size(); ++i) {
      std::cout << ' ' << keptIds[i] << ' ' << kept[i].x << ' ' << kept[i].y;
    }
    std::cout << '\n';
    ++frame;
    points.swap(kept);
    ids.swap(keptIds);
    image.copyTo(previous);
  }
  if (std::cin.gcount() != 0) throw std::runtime_error("Truncated grayscale frame");
  return 0;
}
}

int main(int argc, char **argv) {
  std::ios::sync_with_stdio(false);
  try {
    return run(argc, argv);
  } catch (const std::exception &error) {
    std::cerr << error.what() << '\n';
    return 1;
  }
}
