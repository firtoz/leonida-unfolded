import {
  streetSkyScatteringAltitudes as levels,
  streetSkyScatteringGrid as grid,
} from "../environment/street-sky-scattering";

const angularSamples = grid.directions.length;
const samples = grid.solarSamples.length;
const profiles = 2,
  rowFloats = 4;
export const scatteringLayout = {
  profileFloats: 16,
  profiles,
  mixFloats: 4,
  rowFloats,
  outputStart: levels * samples * profiles,
  workgroupSize: angularSamples,
  scratchBytes: angularSamples * 2 * rowFloats * Float32Array.BYTES_PER_ELEMENT,
} as const;

export const skyScatteringShader = `
struct Profile {
  ray:vec4f,
  mie:vec4f,
  absorption:vec4f,
  planet:vec4f,
}
struct Params {
  weather:array<Profile,${scatteringLayout.profiles}>,
  blend:vec4f,
  directions:array<vec2f,${angularSamples}>,
  solar:array<f32,${samples}>,
}
struct Light {
  source:vec3f,
  reflected:vec3f,
}
@group(0) @binding(0) var<storage,read> params:Params;
@group(0) @binding(1) var<storage,read_write> table:array<vec4f>;
var<workgroup> rays:array<Light,${angularSamples}>;

fn integrate(p:Profile, h0:f32, zSun:f32, direction:vec2f)->Light{
  let radius=p.planet.x;
  let height=p.planet.y;
  let origin=radius+h0;
  let z=direction.y;
  let projection=origin*z;
  let cosTheta=dot(direction,vec2f(sqrt(1.0-zSun*zSun),zSun));
  // Work with differences of squares. Directly subtracting a planet
  // radius from a nearby f32 radial distance loses low-altitude detail.
  let delta=h0*(2.0*radius+h0);
  let ground=projection*projection-delta;
  let toTop=(height-h0)*(2.0*radius+height+h0);
  let root=sqrt(projection*projection+toTop);
  var lengthKm=root-projection;
  if(z<0.0&&ground>0.0){
    lengthKm=delta/(sqrt(ground)-projection);
  }else if(z>0.0){
    lengthKm=toTop/(root+projection);
  }

  let g=p.absorption.a;
  let phaseR=3.0*(1.0+cosTheta*cosTheta)/${16 * Math.PI};
  let phaseM=3.0*(1.0-g*g)*(1.0+cosTheta*cosTheta)/
    (${8 * Math.PI}*(2.0+g*g)*pow(max(${grid.minimumMiePhase},1.0+g*g-2.0*g*cosTheta),1.5));
  let scales=vec2f(p.ray.a,p.mie.a);
  let aerosol=p.mie.rgb+p.absorption.rgb;
  var columns=vec2f(0);
  var start=0.0;
  var light=Light(vec3f(0),vec3f(0));
  for(var i=1u;i<=${grid.raySamples}u;i++) {
    let fraction=f32(i)/${grid.raySamples}.0;
    let end=lengthKm*fraction*fraction;
    let mid=.5*(start+end);
    let rangeSq=delta+mid*(mid+2.0*projection);
    let r=sqrt(radius*radius+rangeSq);
    let h=max(0.,rangeSq/(r+radius));
    let density=exp(-h/scales);
    let local=density*(end-start);
    let halfColumn=columns+.5*local;
    let view=exp(-p.ray.rgb*halfColumn.x-aerosol*halfColumn.y);
    let ray=p.ray.rgb*local.x;
    let particle=p.mie.rgb*local.y;
    light.reflected+=view*(ray+particle);
    let cosine=(origin*zSun+mid*cosTheta)/r;
    if(cosine>-sqrt(2.0*h/radius)){
      let air=2.0/(max(0.0,cosine)+sqrt(cosine*cosine+2.0*scales/radius));
      let solar=density*scales*air;
      let sun=exp(-p.ray.rgb*solar.x-aerosol*solar.y);
      light.source+=view*sun*(phaseR*ray+phaseM*particle);
    }
    columns+=local;
    start=end;
  }
  return light;
}

@compute @workgroup_size(${angularSamples})
fn scatter(@builtin(workgroup_id) group:vec3u,@builtin(local_invocation_index) lane:u32) {
  let p=params.weather[group.z];
  let level=f32(group.x)/${levels - 1}.0;
  rays[lane]=integrate(p,p.planet.y*level*level,params.solar[group.y],params.directions[lane]);
  workgroupBarrier();
  var count=${angularSamples}u;
  while(count>1u){
    let halfCount=(count+1u)/2u;
    if(lane<count-halfCount){
      rays[lane].source+=rays[lane+halfCount].source;
      rays[lane].reflected+=rays[lane+halfCount].reflected;
    }
    workgroupBarrier();
    count=halfCount;
  }
  if(lane==0u) {
    let n=${angularSamples}.0;
    let mean=rays[0].source / max(vec3f(${grid.minimumReturn}*n),vec3f(n)-rays[0].reflected);
    table[(group.z*${samples}u+group.y)*${levels}u+group.x]=vec4f(mean,0.);
  }
}

fn altitude(profile:u32,level:u32)->vec4f {
  let a=table[(profile*${samples}u+u32(params.blend.x))*${levels}u+level];
  let b=table[(profile*${samples}u+u32(params.blend.y))*${levels}u+level];
  return a+(b-a)*params.blend.z;
}

@compute @workgroup_size(${levels})
fn interpolate(@builtin(local_invocation_index) lane:u32) {
  let a=altitude(0u,lane);
  var result=a;
  if(params.blend.w!=0.){result+=(altitude(1u,lane)-a)*params.blend.w;}
  table[${scatteringLayout.outputStart}u+lane]=result;
}
`;
