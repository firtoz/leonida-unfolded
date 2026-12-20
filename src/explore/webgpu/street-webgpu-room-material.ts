export const streetWebgpuRoomParameterFloats = 16;

export const streetWebgpuRoomShader = `
struct RoomMaterial {
  state: vec4<f32>,
  density: vec4<f32>,
  absorption: vec4<f32>,
  flags: vec4<f32>,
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
}
@vertex fn vertexRoom(@location(0) point: vec4<f32>, @location(1) uv: vec2<f32>,
  @location(2) normal: vec4<f32>, @location(3) tint: vec4<f32>,
  @location(4) anchor: vec2<f32>, @location(5) size: vec2<f32>, @location(6) dimensions: vec4<f32>,
  @location(7) tangent: vec4<f32>, @location(8) bitangent: vec4<f32>) -> RoomVertex {
  let v=buildVertex(point,uv,normal,tint,0u);
  return RoomVertex(v.position,v.uv,v.world,safeNormalize(v.normal),v.tint,v.material,dimensions,size,anchor,tangent.xyz,bitangent.xyz);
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
fn sampleRoom(v:RoomVertex) -> vec4<f32> {
  let scale=1.0-v.size.y;
  let rows=round(31.875*v.dimensions.r)+1.0;
  let columnValue=20.0*v.dimensions.a;
  let columns=select(ceil(columnValue),floor(columnValue),v.dimensions.a-.05*trunc(columnValue)<.02);
  let rawExtent=scale*vec3(5.0*v.dimensions.g*rows,columns,room.state.y*v.size.x);
  let extent=max(rawExtent,vec3(1e-7));
  let n=v.normal;
  let u=v.tangent;
  let t=v.bitangent;
  let localFrame=transpose(mat3x3(n/extent.x,u/extent.y,-t/extent.z));
  let relative=v.world-frame.eye.xyz;
  let surface=u*(v.anchor.x-.5)*extent.y+t*(v.anchor.y-.5)*scale;
  let offset=-relative+surface;
  let origin=localFrame*(offset+.5*extent.x*n);
  let eyeRay=safeNormalize(relative);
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
  let widthRepeat=max(1.0,room.state.x+columns-1.0);
  var ray=vec3(foldRoomCoordinate(dot(farWorld,n),extent.x,rows),
    foldRoomCoordinate(dot(farWorld,u),extent.y,widthRepeat),
    foldRoomCoordinate(-dot(farWorld,t),extent.z,room.state.y));
  if(farHit==farTime.x){ray.x=side.x;}
  else if(farHit==farTime.y){ray.y=side.y;}
  else{ray.z=side.z;}
  let turns=round(3.0*v.dimensions.g);
  if(turns==1.0){ray=vec3(-ray.y,ray.x,ray.z);}
  else if(turns==2.0){ray=vec3(-ray.xy,ray.z);}
  else if(turns==3.0){ray=vec3(ray.y,-ray.x,ray.z);}
  let color=textureSample(roomCube,roomCubeSampler,ray).rgb;
  let projectionOrigin=localFrame*(offset+n*(room.state.z*extent.x/rows));
  let middle=projectionOrigin-direction*(projectionOrigin.x/divisor.x);
  let uv=vec2(fract(widthRepeat*(middle.y+.5))*.5,fract(room.state.y*(.5-middle.z)*.5));
  let projected=textureSample(roomProjection,baseSampler,uv);
  let alpha=select(0.0,clamp(projected.a/max(room.state.w,1e-6),0.0,1.0),
    room.flags.x>0.0&&abs(middle.y)<.5&&abs(middle.z)<.5);
  // The blue vertex channel varies across windows with the same valid
  // anchor and extent. Reject invalid boxes and missed rays directly.
  let valid=room.state.y>0.0&&all(rawExtent>vec3(0.0))&&farHit>=max(0.0,nearHit);
  var result=mix(color,projected.rgb,alpha);
  if(room.absorption.w>0.0){
    result=glassRoomColor(v,color,projected.rgb,alpha,(farHit-nearHit)/max(1e-7,length(localRay)),scale*room.state.z,eyeRay);
  }
  return vec4(result,select(0.0,1.0,valid));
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
