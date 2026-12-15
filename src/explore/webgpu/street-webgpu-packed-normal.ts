import { streetPlacedNormals as encoding } from "../assets/street-drawable-constants";

export const placedNormalShader = `
struct Product {
  low:vec3u,
  high:vec3u,
}

// The final signed-normalized rounding needs up to 52 bits. Combine
// 16-bit partial products to compare the two squares without f64.
fn normalProduct(a:vec3u,b:vec3u)->Product{
  let mask=vec3u(65535);
  let lo=a&mask;
  let hi=a>>vec3u(16);
  let left=b&mask;
  let right=b>>vec3u(16);
  let low=lo*left;
  let mid=hi*left+(low>>vec3u(16));
  let cross=lo*right+(mid&mask);
  return Product((low&mask)|(cross<<vec3u(16)),hi*right+(mid>>vec3u(16))+(cross>>vec3u(16)));
}

fn placedNormal(word:u32)->vec3u{
  let bits=select(${encoding.shortBits}u,${encoding.longBits}u,(word>>31u)!=0u);
  let extent=i32((1u<<bits)-1u);
  let code=vec2u(word,word>>bits)&vec2u(u32(extent));
  var xy=vec2i(code)*2-vec2i(extent);
  let z=extent-abs(xy.x)-abs(xy.y);
  if(z<0){
    xy=(vec2i(extent)-abs(xy.yx))*sign(xy);
  }
  let direction=vec3i(xy,z);
  let norm=u32(dot(direction,direction));
  let magnitude=vec3u(abs(direction))*${encoding.signedScale}u;
  // An f32 estimate determines the nearest half-integer boundary. Test
  // it exactly since a single ulp can change a stored normal component.
  // The squared norm is odd, so an exact tie is impossible.
  let base=vec3u(vec3f(magnitude)*inverseSqrt(f32(norm)));
  let edge=base*2u+vec3u(1);
  let sourceSquare=normalProduct(magnitude*2u,magnitude*2u);
  let edgeSquare=normalProduct(edge*edge,vec3u(norm));
  let above=(sourceSquare.high>edgeSquare.high)|
    ((sourceSquare.high==edgeSquare.high)&(sourceSquare.low>edgeSquare.low));
  let rounded=base+select(vec3u(0),vec3u(1),above);
  return vec3u(vec3i(rounded)*sign(direction))&vec3u(65535);
}
`;
