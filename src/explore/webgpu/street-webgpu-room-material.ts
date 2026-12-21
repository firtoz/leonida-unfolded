export const streetWebgpuRoomParameterFloats = 16;

export const streetWebgpuRoomShader = `
struct RoomMaterial {
  state: vec4<f32>,
  density: vec4<f32>, // glass density, optional curved box scale
  absorption: vec4<f32>,
  flags: vec4<f32>, // projection ready, optional fixed depth/scale/height
}
@group(2) @binding(0) var<uniform> room: RoomMaterial;
@group(2) @binding(1) var roomCube: texture_cube<f32>;
@group(2) @binding(2) var roomProjection: texture_2d<f32>;
@group(2) @binding(3) var roomGlassBase: texture_2d<f32>;
@group(2) @binding(4) var roomGlassLayer: texture_2d<f32>;
@group(2) @binding(5) var roomGlassTint: texture_2d<f32>;
@group(2) @binding(6) var roomGlassMask: texture_2d<f32>;
@group(2) @binding(7) var roomGlassLayerMask: texture_2d<f32>;
@group(2) @binding(8) var roomCubeSampler: sampler;

struct RoomVertex {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) world: vec3<f32>,
  @location(2) normal: vec3<f32>,
  @location(3) tint: vec4<f32>,
  @location(4) @interpolate(flat) material: f32,
  @location(5) @interpolate(flat) dimensions: vec4<f32>,
  @location(6) @interpolate(flat) size: vec2<f32>,
  @location(7) anchor: vec2<f32>,
  @location(8) tangent: vec3<f32>,
  @location(9) bitangent: vec3<f32>,
  @location(10) @interpolate(flat) center: vec3<f32>,
}
@vertex fn vertexRoom(@location(0) point: vec4<f32>, @location(1) uv: vec2<f32>,
  @location(2) normal: vec4<f32>, @location(3) tint: vec4<f32>,
  @location(4) anchor: vec2<f32>, @location(5) size: vec2<f32>, @location(6) dimensions: vec4<f32>,
  @location(7) tangent: vec4<f32>, @location(8) bitangent: vec4<f32>) -> RoomVertex {
  let v=buildVertex(point,uv,normal,tint,0u);
  let center=(v.world-frame.eye.xyz)+vec3(-anchor.x,anchor.y-1.0,-size.x);
  return RoomVertex(v.position,v.uv,v.world,safeNormalize(v.normal),v.tint,v.material,dimensions,size,anchor,tangent.xyz,bitangent.xyz,center);
}

fn glassRoomColor(v:RoomVertex,color:vec3<f32>,projected:vec3<f32>,alpha:f32,path:f32,projectedDepth:f32,eyeRay:vec3<f32>) -> vec3<f32> {
  let base=textureSample(roomGlassBase,baseSampler,v.uv);
  let layer=textureSample(roomGlassLayer,baseSampler,v.uv);
  let tint=textureSample(roomGlassTint,baseSampler,v.uv).a;
  let mask=mix(textureSample(roomGlassMask,baseSampler,v.uv).r,textureSample(roomGlassLayerMask,baseSampler,v.uv).r,layer.a);
  let exterior=mix(base.rgb*mix(vec3(1.0),linearColor(v.tint.rgb),tint),layer.rgb,layer.a)*(1.0-clamp(mask,0.0,1.0));
  let distanceWeight=clamp(1.0-vec2(path,projectedDepth)/room.absorption.w,vec2(0.0),vec2(1.0));
  let gain=.025+.975*distanceWeight*distanceWeight;
  let interior=mix(color*gain.x,projected*gain.y,alpha);
  let incidence=max(.0001,abs(dot(v.normal,eyeRay)));
  let density=mix(room.density.x,min(room.density.y,room.density.x/incidence),room.density.z);
  let transmission=exp(-density*room.absorption.xyz*exterior.bgr);
  let glass=select(0.0,1.0-base.a,1.0-textureSampleLevel(roomGlassLayer,baseSampler,v.uv,0.0).a>=.02);
  return mix(exterior,transmission*transmission*mix(exterior,interior,glass),1.0-layer.a);
}
fn foldRoomCoordinate(coordinate:f32,extent:f32,copies:f32) -> f32 {
  let unit=2.0*coordinate*copies/extent;
  let periodic=2.0*fract(.5*unit)-1.0;
  let even=copies-2.0*floor(.5*copies)==0.0;
  return select(2.0*fract(.5*(unit+1.0))-1.0,select(periodic,unit,!even),even||(unit>=-1.0&&unit<=1.0));
}
struct RoomCoordinates {
  ray: vec3<f32>,
  projection: vec2<f32>,
  unwrapped: vec2<f32>,
  path: f32,
  projectedDepth: f32,
  insideProjection: bool,
  valid: bool,
}
fn roomCoordinates(v:RoomVertex,relative:vec3<f32>,eyeRay:vec3<f32>) -> RoomCoordinates {
  // With per-pane sizing the low two red bits select the cube rotation.
  // Constant-size materials instead use green for the quarter turn.
  let fixed=room.flags.z>0.0;
  let curved=room.density.w>0.0;
  let red=u32(round(255.0*v.dimensions.r));
  let rows=1.0+select(f32(red>>2u),round(31.875*v.dimensions.r),fixed);
  let turns=select(red&3u,u32(round(3.0*v.dimensions.g)),fixed);
  let scale=select(select(1.0-v.size.y,room.flags.z,fixed),room.density.w,curved);
  let depth=select(5.0*v.dimensions.g,room.flags.y,fixed);
  let height=select(select(v.size.x,room.flags.w,fixed),1.0,curved);
  let columns=round(20.0*v.dimensions.a);
  let rawExtent=scale*vec3(depth*rows,columns,room.state.y*height);
  let extent=max(rawExtent,vec3(1e-7));
  let n=v.normal;
  let u=v.tangent;
  let t=v.bitangent;
  let surface=u*(v.anchor.x-.5)*extent.y+t*(v.anchor.y-.5)*scale;
  var offset=-relative+surface;
  var boxOrigin=offset+.5*extent.x*n;
  var localFrame=transpose(mat3x3(n/extent.x,u/extent.y,-t/extent.z));
  if(curved){
    // Intersect the same upright volume across the bend. The first two
    // extents exchange roles for the intersection only, before repetition.
    let c=cos(v.size.y);
    let s=sin(v.size.y);
    localFrame=transpose(mat3x3(vec3(c,s,0.0)/extent.y,vec3(-s,c,0.0)/extent.x,vec3(0.0,0.0,1.0/extent.z)));
    offset=-v.center;
    boxOrigin=offset;
  }
  let origin=localFrame*boxOrigin;
  let localRay=localFrame*eyeRay;
  let direction=safeNormalize(localRay);
  let side=select(vec3(-1.0),vec3(1.0),direction>vec3(0.0));
  let divisor=side*max(abs(direction),vec3(1e-7));
  let nearTime=(-.5*side-origin)/divisor;
  let farTime=(.5*side-origin)/divisor;
  let nearHit=max(nearTime.x,max(nearTime.y,nearTime.z));
  let farHit=min(farTime.x,min(farTime.y,farTime.z));
  let far=origin+direction*farHit;
  let farWorld=n*(far.x*extent.x)+u*(far.y*extent.y)-t*(far.z*extent.z);
  let widthRepeat=select(max(1.0,room.state.x+columns-1.0),room.state.x*columns,room.state.x>=1.0);
  let hit=select(vec3(dot(farWorld,n),dot(farWorld,u),-dot(farWorld,t)),far*extent.yxz,curved);
  var ray=vec3(foldRoomCoordinate(hit.x,extent.x,rows),
    foldRoomCoordinate(hit.y,extent.y,widthRepeat),
    foldRoomCoordinate(hit.z,extent.z,room.state.y));
  if(farHit==farTime.x){ray.x=side.x;}
  else if(farHit==farTime.y){ray.y=side.y;}
  else{ray.z=side.z;}
  if(turns==1u){ray=vec3(-ray.y,ray.x,ray.z);}
  else if(turns==2u){ray=vec3(-ray.xy,ray.z);}
  else if(turns==3u){ray=vec3(ray.y,-ray.x,ray.z);}
  let projectionOrigin=localFrame*(offset+n*(room.state.z*extent.x/rows));
  let middle=projectionOrigin-direction*(projectionOrigin.x/divisor.x);
  // Each pair of blue codes shares one quadrant of a 2x2 atlas.
  // Odd codes mirror horizontally. 255 suppresses only the projection.
  let blue=u32(round(v.dimensions.b*255.0));
  let code=select(select(blue/15u,9u,blue>150u),0u,blue==255u);
  let cell=code>>1u;
  let quadrant=vec2(select(0.0,1.0,cell==1u||cell>=3u),select(0.0,1.0,cell>=2u));
  let unwrapped=vec2(widthRepeat*(middle.y+.5),room.state.y*(.5-middle.z));
  let tile=fract(unwrapped);
  let uv=.5*(quadrant+vec2(select(tile.x,1.0-tile.x,(code&1u)!=0u),tile.y));
  let inside=blue!=255u&&abs(middle.y)<.5&&abs(middle.z)<.5;
  let valid=room.state.y>0.0&&all(rawExtent>vec3(0.0))&&farHit>=max(0.0,nearHit);
  return RoomCoordinates(ray,uv,unwrapped,(farHit-nearHit)/max(1e-7,length(localRay)),scale*room.state.z,inside,valid);
}
fn sampleRoom(v:RoomVertex) -> vec4<f32> {
  let relative=v.world-frame.eye.xyz;
  let eyeRay=safeNormalize(relative);
  let coords=roomCoordinates(v,relative,eyeRay);
  let color=textureSample(roomCube,roomCubeSampler,coords.ray).rgb;
  // Choose the mip before wrapping or mirroring the projection. Taking
  // derivatives across a tile boundary would blur a whole strip of glass.
  let projected=textureSampleGrad(roomProjection,baseSampler,coords.projection,
    dpdx(coords.unwrapped),dpdy(coords.unwrapped));
  let alpha=select(0.0,clamp(projected.a/max(room.state.w,1e-6),0.0,1.0),
    room.flags.x>0.0&&coords.insideProjection);
  var result=mix(color,projected.rgb,alpha);
  if(room.absorption.w>0.0){
    result=glassRoomColor(v,color,projected.rgb,alpha,coords.path,coords.projectedDepth,eyeRay);
  }
  return vec4(result,select(0.0,1.0,coords.valid));
}
@fragment fn fragmentRoom(v:RoomVertex) -> @location(0) vec4<f32> {
  let sampled=textureSample(diffuse,baseSampler,v.uv);
  let roomSample=sampleRoom(v);
  // Layered glass composes the exterior itself. On simple panes the
  // diffuse alpha covers the projected room with a sunlit curtain.
  let curtain=select(0.0,sampled.a,room.absorption.w<=0.0 && surfaceMaterial.flags.x!=0u);
  let interior=vec4f(roomSample.rgb,roomSample.a*(1.0-curtain));
  let surface=Vertex(v.position,v.uv,v.world,v.normal,v.tint,v.material,0u,vec4(0.0,0.0,0.0,1.0),vec4f(v.anchor,v.size),v.bitangent,v.dimensions,vec4f(v.uv,0.0,0.0),
    vec4(v.tangent,0.0),vec4(v.bitangent,0.0),vec4f(0.0,1.0,0.0,0.0),1.0);
  return shadeSurfaceWithRoom(surface,sampled,surfaceMaterial.flags.x!=0u,false,vec3(0.0),false,interior,false,unresolvedPlant,dryGround);
}
`;
