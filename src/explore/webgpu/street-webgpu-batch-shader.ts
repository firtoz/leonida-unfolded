import {
  streetWebgpuTerrainCellBatch as terrainBatchLayout,
  streetWebgpuOrderedMeshBatch as orderedMesh,
  streetWebgpuOverviewBatch as overviewBatch,
  streetWebgpuUnifiedTerrain as unifiedTerrain,
} from "./street-webgpu-constants";

export const overviewBatchShader = `
            struct OverviewTile {
              origin: vec2<f32>,
              mask: u32,
              padding: u32,
            }
            @group(${overviewBatch.coverageGroup}) @binding(${overviewBatch.coverageBinding})
            var<storage, read> overviewTiles: array<OverviewTile>;

            @vertex fn vertexOverviewBatch(
              @location(0) point: vec4<f32>, @location(1) uv: vec2<f32>,
              @location(2) normal: vec4<f32>, @location(3) tint: vec4<f32>,
              @location(${overviewBatch.tileLocation}) tile: u32,
            ) -> Vertex {
              var v = buildVertex(point, uv, normal, tint, 0u);
              v.flags = tile;
              return v;
            }

            @fragment fn fragmentOverviewBatch(v: Vertex) -> SceneFragment {
              let tile = overviewTiles[v.flags];
              if (coveredOverviewCell(v.world.xy, tile.origin, tile.mask)) { discard; }
              return sceneFragment(shadeSurface(v, vec4(1.0), false, false, vec3(0.0), false));
            }`;

export const orderedMeshShader = (bindings: readonly number[]) => `
${bindings
  .slice(2)
  .map(
    (binding) =>
      `@group(${terrainBatchLayout.bindGroup}) @binding(${binding}) var cellArray${binding}: texture_2d_array<f32>;`,
  )
  .join("\n")}
@fragment fn fragmentOrderedMesh(v: Vertex) -> SceneFragment {
  let layer = i32(v.flags >> ${terrainBatchLayout.layerShift}u);
  var color = vec4f(0.0);
  switch (v.flags >> ${orderedMesh.bankShift}u) & ${orderedMesh.bankMask}u {
    ${bindings.map((binding) => `case ${binding}u: { color = textureSample(cellArray${binding}, baseSampler, v.uv, layer); }`).join("\n")}
    default: {}
  }
  return sceneFragment(shadeOrdinarySurface(v, color));
}`;

export const unifiedBatchShader = `
@vertex fn vertexUnifiedTerrain(@location(0) point: vec4f, @location(1) uv: vec2f,
    @location(2) normal: vec4f, @location(3) tint: vec4f,
    @location(${terrainBatchLayout.materialLocation}) indices: vec2u,
    @location(${unifiedTerrain.secondaryUvLocation}) secondary: vec2f,
    @location(${unifiedTerrain.thirdUvLocation}) third: vec2f,
    @location(${unifiedTerrain.weightsLocation}) weights: vec4f) -> Vertex {
  var v = buildVertex(point, uv, normal, tint, indices.x);
  v.flags |= indices.y;
  if ((indices.y >> ${unifiedTerrain.materialShift}u) != 0u) {
    v.uv = uv;
    v.layerUvs = vec4f(secondary, third);
    v.roadWeights = weights;
  }
  return v;
}
@fragment fn fragmentUnifiedTerrain(v: Vertex) -> SceneFragment {
  let row = v.flags >> ${unifiedTerrain.materialShift}u;
  if (row == 0u) {
    return sceneFragment(shadeTerrainCell(v));
  }
  let material = roadBatchRows[row - 1u];
  return sceneFragment(shadeProjectedRoadBatch(v, material.material, material.slots));
}
`;
