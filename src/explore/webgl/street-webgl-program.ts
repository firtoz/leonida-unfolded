import { streetSolarTransmittanceShader } from "../environment/street-solar-transmittance";
import { streetAerialHazeShader } from "../environment/street-aerial-haze";
import {
  streetDecalControlSharpness,
  streetDecalPrimaryAlphaFloor,
  streetLayeredWeightFloor,
  streetDiffuseCutoutAlpha,
  streetFrontDecalNormalOffsetMeters,
  streetLeafBacklight,
  streetNavigationStyle,
  streetOverviewAlbedoColorMarker,
  streetOverviewLandMaterial,
  streetOverviewSeabedMaterial,
  streetSkylineMaterial,
  streetVegetationDither,
  surfacePaletteMode,
  unresolvedVehiclePaintMaterial,
  unresolvedVehiclePaintSrgb,
} from "../materials/street-material-constants";
import { streetShadowReceiver } from "../lighting/street-shadow-constants";
import {
  nativePackedTintInstanceTag,
  nativeRegionTintInstanceTag,
  nativeRegionTintMaterial,
  nativePackedTintMaterial,
  nativePaletteMaterial,
} from "../foliage/street-vegetation";
import { CELL } from "../../map/recover";
import { streetHorizon } from "../world/street-world";
import { streetWaterBackdropUnit } from "../world/street-world-render-inputs.hot";
import { overviewTerrainTileSize } from "../world/street-grid";
import { makeProgram } from "../../map/view-gl";
import {
  standardPaletteMaterial,
  terrainDetailUnits,
  terrainProjectedDetailFloor,
  terrainProjectedDetailGain,
  terrainProjectedDetailMipBias,
} from "../terrain/street-terrain-material";
import {
  roadDetailFarDepth,
  roadDetailNearDepth,
  roadHeightMinimumContribution,
  roadParallaxSectorMeters,
  roadParallaxFadeStartMeters,
  roadParallaxFadeSpanMeters,
  roadParallaxRefineStep,
  roadWeightBaseline,
  roadWeightDenominatorMinimum,
} from "../materials/street-road-material";
import { streetRoomCubeUnit } from "../environment/street-cube-texture";
import { streetRoomShader } from "../materials/street-room-material";
import { interiorClipEdgeCapacity, interiorClipEdgeTolerance } from "../world/street-interior";
import {
  streetPropParallaxStartMeters,
  streetPropParallaxFadeMeters,
  streetPropParallaxSteps,
  streetPropParallaxShader,
} from "../materials/street-prop-parallax";
import {
  streetOceanSpectrum,
  streetWaterOpticalDepth,
  streetWaterMaterial,
  streetWaterWave,
  streetWaterReflection as reflectionSettings,
} from "../water/street-water-constants";
import { streetOceanWaveUnits } from "../water/street-ocean-waves";
import { streetDistantShadowUnit, streetShadowUnit } from "../lighting/street-shadows";
import {
  streetCloudNoiseUnit,
  streetCloudShadowUnit,
  streetPreviousSkyUnit,
  streetSkyUnit,
} from "./street-sky";
import {
  nativeCloudVolumeShader,
  streetNativeCloudNoiseUnit,
} from "../environment/street-native-clouds";
import { streetWaterReflectionUnit } from "../water/street-water-reflection";
import { atmosphericScattering } from "../environment/street-atmosphere";
import { streetCloudShadow, streetSolarTransmittance } from "../environment/street-sky-constants";
import { nativeCanopyMaterial, streetCanopySampling } from "../foliage/street-canopy-atlas";
import {
  bindStreetWebglSkyIrradianceBlock,
  streetWebglSkyIrradianceSampling,
} from "./street-webgl-sky-irradiance";

const oceanWaterMaterial = `${streetWaterMaterial.ocean}.0`;
const localWaterMaterial = `${streetWaterMaterial.local}.0`;
const primaryWaterWave = streetWaterWave.primary.join(",");
const secondaryWaterWave = streetWaterWave.secondary.join(",");

const canopyBasis = `
vec3 canopyRight(vec3 axis,vec3 toward){
  vec3 right=cross(axis,toward);
  if(dot(right,right)<1e-8)right=cross(abs(toward.x)<0.8?vec3(1,0,0):vec3(0,1,0),toward);
  return normalize(right);
}
vec3 canopyTileNormal(vec2 tile){
  vec2 xy=vec2(tile.x-tile.y,tile.x+tile.y-7.0)/7.0;
  return normalize(vec3(xy,(1.0-abs(xy.x)-abs(xy.y))*8.0/7.0-1.0/7.0));
}`;

export const vertex = `#version 300 es
#ifndef STREET_ROOMS
#define STREET_ROOMS 0
#endif
precision highp float;
layout(location=0) in vec4 mesh;
layout(location=1) in vec2 texcoord;
layout(location=2) in vec3 instancePosition;
layout(location=3) in vec4 instanceRotation;
layout(location=4) in vec3 instanceScale;
layout(location=5) in vec3 instanceThirdRow;
layout(location=6) in vec3 vertexNormal;
layout(location=7) in vec2 roadUV;
layout(location=8) in vec4 roadVertexWeights;
layout(location=9) in vec2 vertexDecalFactors;
layout(location=11) in vec4 vertexTerrainColor;
layout(location=12) in vec4 vertexTerrainTangent;
layout(location=13) in vec2 vertexTintUV;
layout(location=14) in vec4 vertexSecondaryTangent;
layout(location=15) in vec4 instanceExtras;
uniform vec3 eye;
uniform bool roadHasParallax;
uniform vec2 heading;
uniform vec2 pitch;
uniform float aspect;
uniform float projectionScale;
uniform float nearPlane;
uniform float inverseHalfFarPlane;
uniform bool skyPass;
uniform bool shadowPass;
uniform bool decalPaletteEnabled;
uniform vec3 sunDirection;
uniform vec4 shadowX,shadowY,shadowZ;
uniform bool lightingEnabled;
uniform bool waterReflectionPass;
uniform float waterReflectionPlane;
uniform float waterTime;
uniform float waveStrength;
uniform vec2 waterOrigin;
uniform int instanced;
uniform vec2 propLayerState;
uniform highp vec4 propParallaxMarch;
uniform vec2 staticLayerState;
uniform highp sampler2D propPalette;
uniform vec4 packedSlodCenter;
uniform vec2 packedSlodProjection;
uniform vec4 octaViewWeights;
uniform bool frontOnlyDecal;
uniform vec3 vegetationRange;
uniform vec2 cropChildRange;
out vec3 world;
out vec3 surfaceNormal;
out vec2 materialUV;
out vec2 roadSecondaryUV;
out vec4 roadWeights;
#if STREET_ROOMS
flat out vec4 roomDimensions;
flat out vec2 roomSizeUV;
uniform vec4 roomAbsorption;
#endif
out float decalOpacity;
out float decalBlend;
out vec4 terrainVertexColor;
flat out float propLayerAux;
out float propLayerDirtWeight;
out vec2 propParallaxVertex;
out vec4 terrainTangent;
out vec4 terrainSecondaryTangent;
out vec2 terrainThirdUV;
flat out float material;
flat out int mirroredInstance;
flat out float vegetationCoverage;
flat out vec3 canopyTiles;
flat out vec3 canopyWeights;
flat out vec4 cropImpostor;
flat out float cropHandoff;
out vec4 canopyUV0,canopyUV1,canopyUV2;
out float viewDepth;
flat out vec3 canopyLight,canopyAxis;
flat out float canopyDepthSpan;
out vec2 skyPoint;
vec3 rotateVector(vec3 point){
  vec3 r=2.0*cross(instanceRotation.xyz,point);
  return point+instanceRotation.w*r+cross(instanceRotation.xyz,r);
}
${canopyBasis}
vec4 projectCanopyTile(vec2 tile,vec3 axis,vec3 point,vec3 ray,float radius,vec2 aspect){
  vec3 normal=canopyTileNormal(tile);
  vec3 u=canopyRight(axis,normal),v=cross(u,normal);
  vec2 base=0.5+vec2(dot(point,u),dot(point,v))/(2.0*radius*aspect);
  return vec4(base,base-0.5*vec2(dot(ray,u),dot(ray,v))/aspect);
}
void orderCanopyViews(inout float a,inout float b,inout vec2 tileA,inout vec2 tileB){
  if(a>=b)return;
  float weight=a;a=b;b=weight;
  vec2 tile=tileA;tileA=tileB;tileB=tile;
}
void main(){
  if(skyPass){
    skyPoint=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2))*2.0-1.0;
    gl_Position=vec4(skyPoint,1.0,1.0);
    return;
  }
  if(instanced==2&&packedSlodCenter.w>0.0){
    vec3 delta=instancePosition-eye;
    float horizontalScale=length(vec3(instanceRotation.x,instanceScale.x,instanceThirdRow.x));
    vec3 centerDelta=delta+packedSlodCenter.xyz*horizontalScale;
    float distanceSquared=dot(centerDelta,centerDelta);
    float pivotDistanceSquared=dot(delta,delta);
    if(pivotDistanceSquared>instanceExtras.x*instanceExtras.x||
       pivotDistanceSquared<=instanceExtras.y*instanceExtras.y||
       distanceSquared<instanceExtras.z*instanceExtras.z||
       distanceSquared>instanceExtras.w*instanceExtras.w){
      gl_Position=vec4(2.0,0.0,0.0,1.0);
      return;
    }
  }
  vegetationCoverage=1.0;
  if(instanced!=0&&vegetationRange.y>0.0){
    float distanceToInstance=length(instancePosition-eye);
    vegetationCoverage=vegetationRange.x<vegetationRange.y
      ?(vegetationRange.z>0.0
        ?clamp((vegetationRange.y-distanceToInstance)/(vegetationRange.y-vegetationRange.x),0.0,1.0)
        :1.0-smoothstep(vegetationRange.x,vegetationRange.y,distanceToInstance))
      :float(distanceToInstance<=vegetationRange.y);
    // Coverage is constant across the instance. Zero coverage would discard
    // every fragment in both the color and shadow passes.
    if(vegetationCoverage<=0.0){
      gl_Position=vec4(2.0,0.0,0.0,1.0);
      return;
    }
  }
  world=mesh.xyz;
  materialUV=texcoord;
  surfaceNormal=vertexNormal;
  vec3 tangent=vertexTerrainTangent.xyz;
  mat3 canopyNormalMatrix;
  mirroredInstance=0;
  if(instanced==2){
    vec3 cx=cross(instanceScale,instanceThirdRow);
    vec3 cy=cross(instanceThirdRow,instanceRotation.xyz);
    vec3 cz=cross(instanceRotation.xyz,instanceScale);
    float determinant=dot(instanceRotation.xyz,cx);
    if(mesh.w==${nativeCanopyMaterial}.0){
      canopyNormalMatrix=mat3(cx,cy,cz)*sign(determinant);
      vec3 center=mesh.xyz;
      vec3 centerWorld=vec3(dot(instanceRotation.xyz,center),dot(instanceScale,center),dot(instanceThirdRow,center))+instancePosition;
      vec3 delta=shadowPass?sunDirection:eye-centerWorld;
      if(waterReflectionPass)delta.z=2.0*waterReflectionPlane-eye.z-centerWorld.z;
      vec3 localEye=(cx*delta.x+cy*delta.y+cz*delta.z)/determinant;
      vec3 toward=localEye;
      toward=dot(toward,toward)>1e-8?normalize(toward):vec3(1.0,0.0,0.0);
      vec3 axis=texcoord.y==0.0?vec3(1,0,0):texcoord.y==1.0?vec3(0,1,0):vec3(0,0,1);
      vec3 worldToward=vec3(dot(instanceRotation.xyz,toward),dot(instanceScale,toward),dot(instanceThirdRow,toward));
      if(shadowPass){
        canopyLight=toward;
        canopyAxis=axis;
        canopyDepthSpan=-dot(shadowZ.xyz,worldToward)*texcoord.x;
      }else canopyDepthSpan=length(worldToward)*texcoord.x;
      vec3 right=canopyRight(axis,toward);
      materialUV=vec2(float(gl_VertexID==1||gl_VertexID==2),float(gl_VertexID>=2));
      cropImpostor=vertexTerrainTangent;
      bool packedCanopy=packedSlodCenter.w>0.0;
      vec2 regularAspect=cropImpostor.x>0.0?cropImpostor.xy:vec2(1.0);
      vec2 canopyAspect=packedCanopy?packedSlodProjection:regularAspect;
      cropHandoff=1.0;
      if(!packedCanopy&&cropChildRange.y>cropChildRange.x){
        cropHandoff=clamp((length(instancePosition-eye)-cropChildRange.x)/(cropChildRange.y-cropChildRange.x),0.0,1.0);
      }
      vec2 corner=(materialUV*2.0-1.0)*canopyAspect;
      vec3 point=(right*corner.x+cross(right,toward)*corner.y)*texcoord.x;
      world=center+point;
      surfaceNormal=toward;
      float up=clamp((toward.z+1.0/14.0)*(14.0/15.0),0.0,1.0);
      float denom=max(1e-5,abs(toward.x)+abs(toward.y)+up);
      vec2 view=3.5*clamp(1.0+vec2(toward.y+toward.x,toward.y-toward.x)/denom,0.0,2.0);
      vec2 tile=floor(view),f=fract(view);
      vec2 t0=clamp(tile+float(f.x+f.y>1.0),0.0,7.0);
      vec2 t1=clamp(tile+vec2(1.0,0.0),0.0,7.0);
      vec2 t2=clamp(tile+vec2(0.0,1.0),0.0,7.0);
      canopyWeights=vec3(abs(1.0-f.x-f.y),min(f.x,1.0-f.y),min(f.y,1.0-f.x));
      if(!shadowPass&&octaViewWeights.w>0.0){
        orderCanopyViews(canopyWeights.x,canopyWeights.y,t0,t1);
        orderCanopyViews(canopyWeights.y,canopyWeights.z,t1,t2);
        orderCanopyViews(canopyWeights.x,canopyWeights.y,t0,t1);
        float ramp=clamp(length(delta)*octaViewWeights.x+octaViewWeights.y,0.0,1.0);
        float scale=mix(octaViewWeights.z,octaViewWeights.w,ramp);
        vec2 offCenter=abs(view-3.5);
        float bias=(2.0/7.0)*scale*max(offCenter.x,offCenter.y)*(canopyWeights.x-1.0/3.0);
        float first=canopyWeights.x+bias;
        float middle=clamp(canopyWeights.y-bias*.5,0.0,1.0);
        // The native shader clamps each export and can leave a sum above one.
        canopyWeights=vec3(clamp(first,0.0,1.0),middle,clamp(clamp(1.0-first,0.0,1.0)-middle,0.0,1.0));
      }
      canopyTiles=vec3(dot(t0,vec2(1,8)),dot(t1,vec2(1,8)),dot(t2,vec2(1,8)));
      vec3 ray=shadowPass?-toward:normalize(point-localEye);
      canopyUV0=projectCanopyTile(t0,axis,point,ray,texcoord.x,canopyAspect);
      canopyUV1=projectCanopyTile(t1,axis,point,ray,texcoord.x,canopyAspect);
      canopyUV2=projectCanopyTile(t2,axis,point,ray,texcoord.x,canopyAspect);
    }
    world=vec3(dot(instanceRotation.xyz,world),dot(instanceScale,world),dot(instanceThirdRow,world))+instancePosition;
    tangent=vec3(dot(instanceRotation.xyz,tangent),dot(instanceScale,tangent),dot(instanceThirdRow,tangent));
    mirroredInstance=determinant<0.0?1:0;
    surfaceNormal=vec3(dot(cx,surfaceNormal),dot(cy,surfaceNormal),dot(cz,surfaceNormal))*sign(determinant);
  }else if(instanced==1){
    world=rotateVector(world*instanceScale.xxy)+instancePosition;
    surfaceNormal=rotateVector(vertexNormal/instanceScale.xxy);
    tangent=rotateVector(tangent*instanceScale.xxy);
  }
  if(dot(surfaceNormal,surfaceNormal)>0.0)surfaceNormal=normalize(surfaceNormal);
  roadSecondaryUV=roadUV;
  roadWeights=roadVertexWeights;
#if STREET_ROOMS
  roomDimensions=roadVertexWeights;
  roomSizeUV=vertexTintUV;
#endif
  decalOpacity=vertexDecalFactors.x;
  decalBlend=vertexDecalFactors.y;
  terrainVertexColor=vertexTerrainColor;
  propLayerAux=-1.0;
  propLayerDirtWeight=0.0;
  propParallaxVertex=vec2(vertexTerrainColor.g,abs(instanceScale.x));
  bool instancePalette=propLayerState.x<0.0;
  if(instancePalette)terrainVertexColor.rgb=vec3(1.0);
  if(!shadowPass&&propLayerState.x!=0.0&&instanced==1&&instanceExtras.x<128.0&&
    (!instancePalette||propLayerState.y==0.0||instanceExtras.z==0.0)){
    int width=int(abs(propLayerState.x));
    int shift=8-(width&7);
    int variant=min(int(instanceExtras.x),(width>>shift)-1);
    int index=(variant<<shift)+int(round(vertexTerrainColor.b*255.0));
    int pitch=textureSize(propPalette,0).x;
    vec3 tint=texelFetch(propPalette,ivec2(index%pitch,index/pitch),0).rgb;
    if(instancePalette)terrainVertexColor.rgb=tint;
    else{
      terrainVertexColor=vec4(tint,vertexTerrainColor.r);
      propLayerAux=instanceExtras.y/255.0;
      propLayerDirtWeight=vertexTerrainColor.g*(instanceExtras.z/255.0);
      if(propParallaxMarch.x>0.0)
        propLayerDirtWeight=vertexTerrainColor.a*(instanceExtras.z<255.0?instanceExtras.z/255.0:.4);
    }
  }
  if(!instancePalette&&(mesh.w==${nativePaletteMaterial}.0||mesh.w==${standardPaletteMaterial}.0||decalPaletteEnabled||staticLayerState.x>0.0)){
    vec3 rgb=vertexTerrainColor.rgb;
    terrainVertexColor.rgb=mix(rgb/12.92,pow((rgb+.055)/1.055,vec3(2.4)),step(.04045,rgb));
  }
#if STREET_ROOMS
  if(roomAbsorption.w>0.0){
    vec3 rgb=vertexTerrainColor.rgb;
    terrainVertexColor.rgb=mix(rgb/12.92,pow((rgb+.055)/1.055,vec3(2.4)),step(.04045,rgb));
  }
#endif
  if(mesh.w==${nativePackedTintMaterial}.0){
    terrainVertexColor=vec4(1.0,1.0,1.0,0.0);
    if(instanced==2&&instanceExtras.w==${nativePackedTintInstanceTag}.0){
      vec3 rgb=instanceExtras.rgb;
      terrainVertexColor=vec4(mix(vec3(1.0),rgb*rgb,vertexTintUV.x),vertexTintUV.y);
    }
  }
  if(mesh.w==${nativeRegionTintMaterial}.0&&instanced==2&&instanceExtras.w==${nativeRegionTintInstanceTag}.0)
    terrainVertexColor=vec4(instanceExtras.rgb,1.0);
  terrainTangent=vec4(tangent,vertexTerrainTangent.w*(mirroredInstance==0?1.0:-1.0));
  terrainSecondaryTangent=vertexSecondaryTangent;
  if(mesh.w==${nativeCanopyMaterial}.0&&instanced==2){
    terrainTangent.xyz=canopyNormalMatrix[0];
    terrainSecondaryTangent.xyz=canopyNormalMatrix[1];
    terrainVertexColor.xyz=canopyNormalMatrix[2];
  }
  terrainThirdUV=vertexTintUV;
  material=mesh.w;
  if(shadowPass){
    vec4 point=vec4(world,1.0);
    gl_Position=vec4(dot(point,shadowX),dot(point,shadowY),dot(point,shadowZ),1.0);
    return;
  }
  if(lightingEnabled&&material==${oceanWaterMaterial}){
    vec2 p=world.xy+waterOrigin;
    float swell=${streetWaterWave.primaryHeight}*sin(dot(p,vec2(${primaryWaterWave}))-waterTime*${streetWaterWave.primarySpeed})
      +${streetWaterWave.secondaryHeight}*sin(dot(p,vec2(${secondaryWaterWave}))-waterTime*${streetWaterWave.secondarySpeed});
    world.z+=swell*waveStrength*smoothstep(.4,2.5,materialUV.x)*(1.0-smoothstep(${streetWaterWave.vertexFadeStartMeters}.0,${streetWaterWave.vertexFadeEndMeters}.0,distance(eye.xy,world.xy)));
  }
  vec3 d=world-eye;
  if(roadHasParallax){
    vec3 tangent=vertexSecondaryTangent.xyz;
    vec3 bitangent=cross(tangent,surfaceNormal)*vertexSecondaryTangent.w;
    float fade=(1.0-vertexDecalFactors.x)*clamp(1.0-(length(d)-${roadParallaxFadeStartMeters}.0)/${roadParallaxFadeSpanMeters}.0,0.0,1.0);
    terrainSecondaryTangent=vec4(dot(tangent,d),dot(bitangent,d),dot(surfaceNormal,d),fade);
  }
  if(waterReflectionPass)d.z=2.0*waterReflectionPlane-world.z-eye.z;
  // A shallow overlap with the receiver can outlast raster depth bias.
  if(frontOnlyDecal)d+=surfaceNormal*${streetFrontDecalNormalOffsetMeters};
  if(material==${streetNavigationStyle.materialId}.0)d.z+=${streetNavigationStyle.offsetMeters};
  float ahead=dot(d.xy,heading);
  float depth=ahead*pitch.x+d.z*pitch.y;
  viewDepth=depth;
  float up=d.z*pitch.x-ahead*pitch.y;
  float right=dot(d.xy,vec2(heading.y,-heading.x));
  gl_Position=vec4(right*projectionScale/aspect,up*projectionScale,
    depth*(1.0+nearPlane*inverseHalfFarPlane)-2.0*nearPlane,depth);
}`;
const canopyAtlasSampling = `
vec2 canopyTile(float tile){
  return vec2(mod(tile,8.0),floor(tile/8.0));
}
vec2 clampCanopyUV(vec2 uv){
  vec2 inset=vec2(8,4)/vec2(textureSize(materialColor,0));
  return clamp(uv,inset,1.0-inset);
}
vec2 canopyAtlasUV(float tile,vec2 uv){
  return (canopyTile(tile)+clampCanopyUV(uv))/vec2(16.0,8.0);
}
float canopyReprojection(vec3 coverage,vec3 depth,float total){
  return clamp(2.0*dot(coverage,0.5-depth)/(total+${streetCanopySampling.reprojectionEpsilon}),-1.0,1.0);
}`;

export const fixedDepthShadowFragment = `#version 300 es
precision highp float;
in vec2 materialUV;
flat in float vegetationCoverage;
uniform sampler2D materialColor;
uniform int alphaLayer;
void main(){
  if(vegetationCoverage<=0.0||(alphaLayer==2&&texture(materialColor,materialUV).a<${streetDiffuseCutoutAlpha}))discard;
}`;

export const shadowFragment = `#version 300 es
precision highp float;
in vec2 materialUV;
flat in float material,vegetationCoverage,canopyDepthSpan;
flat in vec3 canopyTiles,canopyWeights,canopyLight,canopyAxis;
flat in vec4 cropImpostor;
in vec4 canopyUV0,canopyUV1,canopyUV2;
uniform sampler2D materialColor;
uniform int alphaLayer;
${canopyBasis}
${canopyAtlasSampling}
const vec2 depthHalf=vec2(.5,0.0);
float surfaceTowardSun(float tile,vec2 uv,float depth){
  vec3 normal=canopyTileNormal(canopyTile(tile));
  vec3 right=canopyRight(canopyAxis,normal);
  vec2 location=(clampCanopyUV(uv)-.5)*(cropImpostor.x>0.0?cropImpostor.xy:vec2(1.0));
  // Express the tile sample in the light-facing card's local depth.
  return dot(canopyLight,right*location.x+cross(right,normal)*location.y+normal*(.5-depth));
}
void main(){
  if(vegetationCoverage<=0.0)discard;
  gl_FragDepth=gl_FragCoord.z;
  if(alphaLayer!=2)return;
  if(material!=${nativeCanopyMaterial}.0){
    if(texture(materialColor,materialUV).a<.5)discard;
    return;
  }
  vec2 d0=texture(materialColor,canopyAtlasUV(canopyTiles.x,canopyUV0.xy)+depthHalf,${streetCanopySampling.samplingLodBias}.0-${streetCanopySampling.samplingLodWeight}.0*canopyWeights.x).rg;
  vec2 d1=texture(materialColor,canopyAtlasUV(canopyTiles.y,canopyUV1.xy)+depthHalf,${streetCanopySampling.samplingLodBias}.0-${streetCanopySampling.samplingLodWeight}.0*canopyWeights.y).rg;
  vec2 d2=texture(materialColor,canopyAtlasUV(canopyTiles.z,canopyUV2.xy)+depthHalf,${streetCanopySampling.samplingLodBias}.0-${streetCanopySampling.samplingLodWeight}.0*canopyWeights.z).rg;
  vec3 coverage=canopyWeights*vec3(d0.g,d1.g,d2.g);
  float total=dot(coverage,vec3(1.0));
  if(total<=0.0)discard;
  float shift=canopyReprojection(coverage,vec3(d0.r,d1.r,d2.r),total);
  vec2 uv0=mix(canopyUV0.xy,canopyUV0.zw,shift);
  vec2 uv1=mix(canopyUV1.xy,canopyUV1.zw,shift);
  vec2 uv2=mix(canopyUV2.xy,canopyUV2.zw,shift);
  d0=texture(materialColor,canopyAtlasUV(canopyTiles.x,uv0)+depthHalf).rg;
  d1=texture(materialColor,canopyAtlasUV(canopyTiles.y,uv1)+depthHalf).rg;
  d2=texture(materialColor,canopyAtlasUV(canopyTiles.z,uv2)+depthHalf).rg;
  coverage=canopyWeights*vec3(d0.g,d1.g,d2.g);
  total=dot(coverage,vec3(1.0));
  // Reproduce the ordered test with unit gain, zero floor and no additional fade.
  ivec2 pixel=ivec2(gl_FragCoord.xy)&1;
  vec4 thresholds=vec4(${streetCanopySampling.shadowThresholds.join(",")});
  if(${streetCanopySampling.shadowCoverageGain}.0*total<thresholds[pixel.x+2*pixel.y])discard;
  vec3 depths=vec3(surfaceTowardSun(canopyTiles.x,uv0,d0.r),
    surfaceTowardSun(canopyTiles.y,uv1,d1.r),surfaceTowardSun(canopyTiles.z,uv2,d2.r));
  float towardSun=dot(coverage,depths)/(total+${streetCanopySampling.reprojectionEpsilon});
  // WebGL's forward depth reverses the native conservative max.
  gl_FragDepth=max(0.0,gl_FragCoord.z-max(0.0,towardSun)*canopyDepthSpan);
}`;

export const fragment = `#version 300 es
precision highp float;
in vec3 world;
in vec2 skyPoint;
in vec3 surfaceNormal;
in vec2 materialUV;
flat in vec3 canopyTiles;
flat in vec3 canopyWeights;
flat in vec4 cropImpostor;
flat in float cropHandoff;
flat in float canopyDepthSpan;
in vec4 canopyUV0,canopyUV1,canopyUV2;
in vec2 roadSecondaryUV;
in float viewDepth;
in vec4 roadWeights;
in float decalOpacity;
in float decalBlend;
in vec4 terrainVertexColor;
flat in float propLayerAux;
in float propLayerDirtWeight;
in vec2 propParallaxVertex;
in vec4 terrainTangent;
in vec4 terrainSecondaryTangent;
in vec2 terrainThirdUV;
flat in float material;
flat in int mirroredInstance;
flat in float vegetationCoverage;
uniform vec3 eye;
uniform vec2 heading;
uniform vec2 pitch;
uniform float aspect;
uniform float projectionScale;
uniform bool skyPass;
uniform bool skyBake;
uniform int interiorClipEdgeCount;
uniform vec2 interiorClipScale;
uniform vec4 interiorClipEdges[${interiorClipEdgeCapacity}];
uniform bool skyHdr;
uniform bool hasSkyEnvironment;
#if STREET_SKY
uniform sampler2D skyEnvironment;
#endif
#if STREET_SKY_BLEND
uniform sampler2D previousSkyEnvironment;
uniform float previousSkyAmount;
#endif
uniform bool sunShadows;
uniform bool canopySampleCoverage;
uniform vec4 shadowX,shadowY,shadowZ;
#if STREET_SHADOWS
uniform highp sampler2DArrayShadow shadowDepth;
uniform float shadowLayer;
uniform float shadowPreviousWeight;
uniform vec4 shadowPreviousX;
uniform vec4 shadowPreviousY;
uniform vec4 shadowPreviousZ;
#endif
#if STREET_DISTANT_SHADOWS
uniform bool sunDistantShadows;
uniform highp sampler2DShadow distantShadowDepth;
uniform vec4 distantShadowX,distantShadowY,distantShadowZ;
#endif
uniform bool lightingEnabled;
uniform vec3 sunDirection;
uniform vec3 sunlight;
uniform vec4 sunTransmittance[${streetSolarTransmittance.entries}];
uniform vec3 skyLight;
uniform vec3 groundLight;
uniform vec3 ambientSkyGain;
uniform vec3 octaDiffuseTint;
uniform vec2 octaDiffuseRamp;
uniform vec3 horizonColor;
uniform vec3 zenithColor;
uniform float cloudCover;
uniform vec4 cloudLayer;
uniform vec4 cloudShape;
uniform vec3 cloudNoiseWeights;
uniform vec3 cloudObserver;
${nativeCloudVolumeShader}
#if STREET_CLOUD_NOISE
uniform highp sampler3D cloudNoiseVolume;
uniform bool hasCloudNoiseVolume;
#endif
#if STREET_CLOUD_SHADOWS
uniform sampler2D cloudShadowMask;
uniform vec3 cloudShadowRegion;
uniform float cloudShadowAlpha;
uniform bool cloudShadowBake;
uniform bool hasCloudShadows;
#endif
uniform vec3 fogProfile;
uniform vec4 hazeAirProfile;
uniform float cameraAltitude;
uniform sampler2D aerial;
uniform float waterTime;
uniform float waveStrength;
uniform vec2 waterOrigin;
uniform bool waterDepthOnly;
#if STREET_OCEAN_WAVES
uniform bool hasOceanWaves;
uniform highp sampler2DArray oceanWaves0;
uniform highp sampler2DArray oceanWaves1;
uniform vec3 oceanBandLengths;
uniform float oceanPhaseBlend;
#endif
uniform bool hasWaveTexture;
uniform bool hasAuthoredWaterBump;
uniform bool hasWaterFoam;
uniform bool hasWaterOptics;
uniform bool archivedInlandMedium;
uniform bool pauseMapOpticalDepth;
uniform vec4 waterOpticsBounds;
uniform bool hasWaterTileRegion;
uniform vec4 waterTileBounds;
uniform bool hasWaterBackdrop;
uniform bool waterBackdropNeedsBottom;
uniform bool hasWaterSceneDepth;
#if STREET_REFRACTION
uniform sampler2D waterBackdrop;
uniform float nearPlane;
uniform float inverseHalfFarPlane;
#endif
uniform vec2 waterViewport;
uniform bool waterReflectionPass;
uniform bool hasWaterReflection;
uniform float waterReflectionPlane;
#if STREET_REFLECTION
uniform sampler2D waterReflection;
#endif
uniform vec3 waterReflectionEye;
uniform vec4 waterReflectionAngles;
uniform vec2 waterReflectionProjection;
uniform sampler2D materialColor;
uniform bool useMaterial;
uniform highp uint overviewCoveredCells;
uniform bool hasDetailNormal;
uniform vec2 detailNormalBumpiness;
uniform bool foliageLighting;
uniform bool roadEnabled;
uniform bool roadVertexOnly;
uniform bool roadUsesHeight;
uniform bool roadAuthoredHeight;
uniform bool roadSurfaceTint;
uniform bool roadInverseVertexAlpha;
uniform vec4 roadVertexTintAmount,roadVertexTintScale;
uniform bool roadLocalVertexColor;
uniform bool roadHasDetail;
uniform bool roadHasParallax;
uniform vec2 roadControlOrigin;
uniform vec4 roadParallaxStrength;
uniform vec4 roadParallaxCenter;
uniform vec4 roadParallaxRefine;
uniform vec4 roadDetailU,roadDetailV,roadDetailStrength,roadDetailNormalStrength;
uniform vec4 roadHeightChannels;
uniform vec4 roadColorReference;
uniform int roadMaskUV;
uniform float roadProjectedDetail;
uniform bool terrainEnabled;
uniform bool terrainProjectedDetail;
#if STREET_TERRAIN_DETAIL
uniform bool terrainLocalDetail;
uniform bool roadHasBaseNormals;
uniform vec4 roadBaseNormalStrength;
uniform vec4 terrainDetailU,terrainDetailV,terrainDetailStrength;
uniform sampler2D terrainDetailMaps[3];
#endif
uniform bool terrainNativeLocalBlend;
uniform bool terrainHasHeightLayers;
uniform bool terrainSectorHeightBlend;
uniform vec2 propLayerState;
uniform vec2 staticLayerState;
uniform vec4 staticDetail0;
uniform vec4 staticDetail1;
uniform vec4 staticLayerMarch;
uniform vec4 staticLayerControlChannels;
uniform vec2 staticLayerPaletteStrength;
uniform vec2 staticLayerSecondaryScale;
uniform bool staticLayerControlUV0;
uniform int staticLayerDirt;
uniform bool staticLayerDirtUV1;
uniform bool staticLayerNormals;
uniform bool twoLayerDecal;
uniform bool hasDecalControl;
uniform float retroBlend;
uniform bool retroPrimaryUV0;
uniform bool decalPaletteEnabled;
uniform sampler2D roadMask;
uniform int surfacePaletteMode;
uniform float surfacePaletteMaskScale;
uniform float surfacePaletteBackBlend;
uniform vec4 surfacePaletteAlternate;
uniform float surfaceDecalReciprocal;
uniform highp sampler2D roadColors[4];
uniform vec4 roadPrimary;
uniform vec4 roadSecondary;
uniform vec4 roadPrimaryLayers;
uniform vec4 roadPowers;
uniform sampler2D terrainHeights[4];
${streetRoomShader}
uniform bool terrainUsesVertexWeights;
uniform bool terrainBlendsVertexWeights;
uniform bool terrainMaskUV3;
uniform vec4 terrainSecondaryLayers;
uniform vec4 terrainHeightGain;
uniform vec4 terrainHeightBias;
uniform sampler2D terrainTint;
uniform bool terrainHasTint;
uniform int terrainTintUVMode;
uniform bool terrainTintInset;
uniform bool terrainTintUsesAlpha;
uniform vec4 terrainTintMode;
uniform vec4 terrainTintScale;
uniform vec4 terrainTintAmount;
uniform bool terrainHasVertexTint;
uniform bool terrainVertexTintBeforeSector;
uniform bool terrainVertexTintUsesAlpha;
uniform vec4 terrainVertexTintInvertAlpha;
uniform vec4 terrainVertexTintMode;
uniform vec4 terrainVertexTintScale;
uniform vec4 terrainVertexTintAmount;
uniform bool terrainHasNormals;
uniform sampler2D terrainNormals[4];
uniform bvec4 terrainNormalAvailable;
uniform vec4 terrainNormalStrength;
uniform int alphaLayer;
uniform bool frontOnlyDecal;
uniform vec4 aerialRect;
uniform bool aerialUsesOverview;
uniform vec3 groundAtlas;
out vec4 color;
float grain(vec3 p){
  p=fract(p*0.1031);p+=dot(p,p.yxz+33.33);
  return fract((p.x+p.y)*p.z);
}
vec3 linearColor(vec3 c){
  return mix(c/12.92,pow((c+0.055)/1.055,vec3(2.4)),step(0.04045,c));
}
vec3 srgbColor(vec3 c){
  return mix(c*12.92,1.055*pow(c,vec3(1.0/2.4))-0.055,step(0.0031308,c));
}
${canopyAtlasSampling}
${streetPropParallaxShader}
vec3 canopyNormal(vec4 sampleValue){
  if(max(sampleValue.b,sampleValue.a)<.03*sampleValue.g||sampleValue.g<1e-5)return vec3(0);
  vec2 oct=clamp((sampleValue.ba/sampleValue.g-128.0/255.0)*(255.0/112.0),-1.0,1.0);
  vec3 normal=vec3(oct,1.0-abs(oct.x)-abs(oct.y));
  normal.xy+=(1.0-2.0*step(vec2(0.0),normal.xy))*max(0.0,-normal.z);
  return normalize(normal)*sampleValue.g;
}
vec4 sampleWorldMaterial(vec2 uv,bool normalEnabled,out vec3 atlasNormal,out float atlasDisplacement){
  atlasNormal=vec3(0);
  atlasDisplacement=0.0;
  if(material!=${nativeCanopyMaterial}.0)return texture(materialColor,uv);
  vec2 depthHalf=vec2(.5,0);
  vec4 d0=texture(materialColor,canopyAtlasUV(canopyTiles.x,canopyUV0.xy)+depthHalf,${streetCanopySampling.samplingLodBias}.0-${streetCanopySampling.samplingLodWeight}.0*canopyWeights.x);
  vec4 d1=texture(materialColor,canopyAtlasUV(canopyTiles.y,canopyUV1.xy)+depthHalf,${streetCanopySampling.samplingLodBias}.0-${streetCanopySampling.samplingLodWeight}.0*canopyWeights.y);
  vec4 d2=texture(materialColor,canopyAtlasUV(canopyTiles.z,canopyUV2.xy)+depthHalf,${streetCanopySampling.samplingLodBias}.0-${streetCanopySampling.samplingLodWeight}.0*canopyWeights.z);
  vec3 coverage=canopyWeights*vec3(d0.g,d1.g,d2.g);
  float total=dot(coverage,vec3(1.0));
  float shift=canopyReprojection(coverage,vec3(d0.r,d1.r,d2.r),total);
  atlasDisplacement=canopyDepthSpan*shift;
  vec2 surface0=canopyAtlasUV(canopyTiles.x,mix(canopyUV0.xy,canopyUV0.zw,shift));
  vec2 surface1=canopyAtlasUV(canopyTiles.y,mix(canopyUV1.xy,canopyUV1.zw,shift));
  vec2 surface2=canopyAtlasUV(canopyTiles.z,mix(canopyUV2.xy,canopyUV2.zw,shift));
  // Compute gradients before the coverage branch so mip selection is valid
  // for leaf edges, where adjacent fragments can take different paths.
  vec2 dx0=dFdx(surface0),dy0=dFdy(surface0);
  vec2 dx1=dFdx(surface1),dy1=dFdy(surface1);
  vec2 dx2=dFdx(surface2),dy2=dFdy(surface2);
  if(total<=0.0)return vec4(0.0);
  vec4 value=textureGrad(materialColor,surface0,dx0,dy0)*canopyWeights.x
    +textureGrad(materialColor,surface1,dx1,dy1)*canopyWeights.y
    +textureGrad(materialColor,surface2,dx2,dy2)*canopyWeights.z;
  if(normalEnabled&&(canopySampleCoverage?value.a>0.0:value.a>=.5)){
    // Sample the normal half at the same reprojected surface and mip as color.
    // Explicit gradients remain valid with coverage-varying control flow.
    vec3 local=canopyNormal(textureGrad(materialColor,surface0+depthHalf,dx0,dy0))*canopyWeights.x
      +canopyNormal(textureGrad(materialColor,surface1+depthHalf,dx1,dy1))*canopyWeights.y
      +canopyNormal(textureGrad(materialColor,surface2+depthHalf,dx2,dy2))*canopyWeights.z;
    atlasNormal=vec3(dot(terrainTangent.xyz,local),dot(terrainSecondaryTangent.xyz,local),dot(terrainVertexColor.xyz,local));
  }
  return vec4(srgbColor(value.rgb/max(value.a,1e-5)),value.a);
}
vec4 sampleWorldMaterial(vec2 uv){
  vec3 unusedNormal;
  float unusedDisplacement;
  return sampleWorldMaterial(uv,false,unusedNormal,unusedDisplacement);
}
#if STREET_REFRACTION
float sceneDistance(float depth){
  return nearPlane/max(.000001,1.0-depth+.5*nearPlane*inverseHalfFarPlane);
}
#endif
vec4 layeredDecal(vec4 primary,vec2 uv){
  vec2 uv0=retroBlend>0.0&&!decalPaletteEnabled?vec2(uv.x,1.0-uv.y):uv;
  vec2 primaryUV=retroPrimaryUV0?uv0:roadSecondaryUV;
  vec2 secondaryUV=retroPrimaryUV0?roadSecondaryUV:uv0;
  vec4 secondary=texture(roadMask,secondaryUV);
  if(retroBlend>0.0)primary=texture(materialColor,primaryUV);
  // Blend the two authored diffuse layers using vertex weight and control blue.
  float weight=clamp(decalBlend*(hasDecalControl?1.0+texture(roadColors[0],uv).b:1.0),0.0,1.0);
  float sharpness=retroBlend>0.0?retroBlend:hasDecalControl?${streetDecalControlSharpness}.0:1.0;
  weight=weight/mix(sharpness,1.0,weight)*secondary.a;
  vec3 a=linearColor(primary.rgb),b=linearColor(secondary.rgb);
  if(decalPaletteEnabled){
    a*=mix(vec3(1.0),terrainVertexColor.rgb,texture(roadColors[1],primaryUV).a);
    b*=mix(vec3(1.0),terrainVertexColor.rgb,texture(roadColors[2],secondaryUV).a);
    if(primary.a<${streetDecalPrimaryAlphaFloor})return vec4(srgbColor(b),secondary.a*weight);
  }
  vec3 mixed=mix(a,b,weight);
  return vec4(srgbColor(mixed),mix(primary.a,secondary.a,weight));
}
vec4 surfaceDecal(vec4 primary){
  vec4 secondary=texture(materialColor,roadSecondaryUV);
  float control=texture(roadMask,materialUV).b;
  float raw=clamp(roadWeights.r*(1.0+control),0.0,1.0);
  float weight=clamp(raw/max(.01,mix(surfaceDecalReciprocal,1.0,raw)),0.0,1.0)*secondary.a;
  vec3 secondaryColor=linearColor(secondary.rgb);
  bool secondaryOnly=primary.a<.025;
  vec3 color=secondaryOnly?secondaryColor:mix(linearColor(primary.rgb),secondaryColor,weight);
  vec4 dirt=texture(roadColors[0],roadSecondaryUV);
  float dirtWeight=dirt.a*roadWeights.g;
  vec3 muted=mix(color,vec3(dot(color,vec3(.2125,.7154,.0721))),dirtWeight);
  vec3 dirtBlend=mix(2.0*dirt.rgb*muted,1.0-2.0*(1.0-dirt.rgb)*(1.0-muted),step(.5,dirt.rgb));
  float alpha=secondaryOnly?secondary.a*weight:mix(primary.a,secondary.a,weight);
  return vec4(srgbColor(mix(color,dirtBlend,dirtWeight)),alpha);
}
vec2 roadSurfaceChannels(vec4 texel,float compressed){
  return mix(texel.rg,texel.ba,compressed);
}
vec3 roadLayerLinear(vec3 color,float reference){
  return reference>=0.0?color:linearColor(color);
}
float roadLayerMean(sampler2D source,vec2 uv,float reference){
  return reference>=0.0?reference:dot(linearColor(textureLod(source,uv,12.0).rgb),vec3(0.2126,0.7152,0.0722));
}
vec3 tintRoadLayer(vec3 diffuse,vec3 tint,float coverage,vec3 vertexTint,float vertexAmount){
  vec3 vertex=mix(diffuse,clamp(diffuse*vertexTint,0.0,1.0),vertexAmount);
  // The admitted material sets the vertex-first selector at +0x180.
  vec3 textured=mix(vertex,clamp(vertex*tint,0.0,1.0),clamp(coverage,0.0,1.0));
  return mix(textured,vertex,terrainVertexColor.a);
}
vec3 roadDetailSample(sampler2D atlas,vec2 uv,float weight,bool inRange){
  vec2 dx=dFdx(uv),dy=dFdy(uv);
  if(!inRange||weight<=0.0)return vec3(0.5);
  return textureGrad(atlas,uv,dx,dy).rgb;
}
float roadDetailGain(float blue,float weight,float strength){
  return 1.0+strength*(2.0*clamp(0.5+(blue-0.5)*weight,0.0,1.0)-1.0);
}
float roadDetailGain(sampler2D atlas,vec2 uv,float weight,float strength,bool inRange){
  return roadDetailGain(roadDetailSample(atlas,uv,weight,inRange).b,weight,strength);
}
vec3 terrainNormalInWorld(vec3 direction,vec4 frame,vec3 normal);
vec3 roadNormalDirection(vec2 rg,float weight,float fade,vec2 base){
  vec2 detail=(rg*2.0-1.0)*weight;
  float detailZ=sqrt(max(0.0001,1.0-dot(detail,detail)));
  float baseZ=sqrt(max(0.0001,1.0-dot(base,base)));
  return normalize(vec3(base+detail*fade,baseZ*mix(1.0,detailZ,fade)));
}
vec3 roadColor(inout vec3 normal){
  float vertexResidual=clamp(1.0-dot(roadWeights.rgb,vec3(1.0)),0.0,1.0);
  vec4 weights=vec4(roadWeights.rgb,vertexResidual);
  if(!roadVertexOnly){
    vec2 maskUV=roadMaskUV==3?terrainThirdUV:roadMaskUV==1?roadSecondaryUV:materialUV;
    vec3 mask=texture(roadMask,maskUV).rgb;
    float maskResidual=clamp(1.0-dot(mask,vec3(1.0)),0.0,1.0);
    weights=mix(vec4(mask,maskResidual),weights,roadWeights.a);
  }
  vec2 primary=materialUV*roadPrimary.xy+roadPrimary.zw;
  vec2 secondary=roadSecondaryUV*roadSecondary.xy+roadSecondary.zw;
  vec2 uv0=mix(secondary,primary,roadPrimaryLayers.x),uv1=mix(secondary,primary,roadPrimaryLayers.y);
  vec2 uv2=mix(secondary,primary,roadPrimaryLayers.z),uv3=mix(secondary,primary,roadPrimaryLayers.w);
  vec4 packedAlpha=vec4(0.0),baseHeights=vec4(0.0);
  if(roadAuthoredHeight){
    vec2 layer0=roadSurfaceChannels(texture(terrainHeights[0],uv0),roadHeightChannels.x);
    vec2 layer1=roadSurfaceChannels(texture(terrainHeights[1],uv1),roadHeightChannels.y);
    vec2 layer2=roadSurfaceChannels(texture(terrainHeights[2],uv2),roadHeightChannels.z);
    vec2 layer3=roadSurfaceChannels(texture(terrainHeights[3],uv3),roadHeightChannels.w);
    baseHeights=vec4(layer0.x,layer1.x,layer2.x,layer3.x);
    packedAlpha=vec4(layer0.y,layer1.y,layer2.y,layer3.y);
    weights=clamp(weights*max(vec4(${roadHeightMinimumContribution}),(baseHeights-terrainHeightBias)*terrainHeightGain),0.0,1.0);
  }else if(roadUsesHeight){
    vec4 heights=vec4(terrainHeightBias.x>${roadHeightMinimumContribution}?roadSurfaceChannels(texture(terrainHeights[0],uv0),roadHeightChannels.x).x:0.0,
      terrainHeightBias.y>${roadHeightMinimumContribution}?roadSurfaceChannels(texture(terrainHeights[1],uv1),roadHeightChannels.y).x:0.0,
      terrainHeightBias.z>${roadHeightMinimumContribution}?roadSurfaceChannels(texture(terrainHeights[2],uv2),roadHeightChannels.z).x:0.0,
      terrainHeightBias.w>${roadHeightMinimumContribution}?roadSurfaceChannels(texture(terrainHeights[3],uv3),roadHeightChannels.w).x:0.0);
    weights=clamp(weights*max(vec4(${roadHeightMinimumContribution}),terrainHeightBias-heights)*terrainHeightGain,0.0,1.0);
  }
  weights/=max(max(max(weights.x,weights.y),max(weights.z,weights.w)),${roadWeightDenominatorMinimum});
  weights=pow(weights,roadPowers)-${roadWeightBaseline};
  // Count the zero-weight auxiliary lane in the traced height-blend path.
  float normalization=dot(weights,vec4(1.0))-(roadAuthoredHeight?${roadWeightBaseline}:0.0);
  weights=clamp(weights/max(normalization,${roadWeightDenominatorMinimum}),0.0,1.0);
  if(roadHasParallax){
    vec2 sectorUV=(world.xy-roadControlOrigin)/${roadParallaxSectorMeters}.0;
    float control=textureLod(terrainTint,vec2(sectorUV.x,1.0-sectorUV.y),0.0).r;
    // Use the initialized camera state, with the displacement override off.
    float fade=terrainSecondaryTangent.w*(1.0-control);
    vec3 viewTangent=terrainSecondaryTangent.xyz;
    viewTangent*=inversesqrt(max(dot(viewTangent,viewTangent),1e-10));
    vec2 direction=viewTangent.xy/min(-1.0,viewTangent.z);
    float refine=dot(weights,roadParallaxRefine);
    vec2 ray=direction*(refine*fade>0.0?fade:0.0);
    vec2 shifted=primary+ray*dot(weights,roadParallaxStrength*(baseHeights-1.0+roadParallaxCenter));
    vec4 shiftedHeights=vec4(
      roadSurfaceChannels(texture(terrainHeights[0],shifted),roadHeightChannels.x).x,
      roadSurfaceChannels(texture(terrainHeights[1],shifted),roadHeightChannels.y).x,
      roadSurfaceChannels(texture(terrainHeights[2],shifted),roadHeightChannels.z).x,
      roadSurfaceChannels(texture(terrainHeights[3],shifted),roadHeightChannels.w).x);
    vec2 refined=shifted-ray*${roadParallaxRefineStep}*refine*(1.0-dot(weights,shiftedHeights));
    uv0=refined;uv1=refined;uv2=refined;uv3=refined;
  }
  vec3 c0=roadLayerLinear(texture(roadColors[0],uv0).rgb,roadColorReference.x);
  vec3 c1=roadLayerLinear(texture(roadColors[1],uv1).rgb,roadColorReference.y);
  vec3 c2=roadLayerLinear(texture(roadColors[2],uv2).rgb,roadColorReference.z);
  vec3 c3=roadLayerLinear(texture(roadColors[3],uv3).rgb,roadColorReference.w);
  if(roadLocalVertexColor){
    vec3 vertexTint=linearColor(terrainVertexColor.rgb);
    c0*=vertexTint;
    c1*=vertexTint;
    c2*=vertexTint;
    c3*=vertexTint;
  }else if(roadSurfaceTint){
    vec3 tint=texture(terrainTint,materialUV).rgb;
    vec3 vertexTint=linearColor(terrainVertexColor.rgb);
    vec4 sectorWeight=packedAlpha*terrainTintAmount;
    vec4 vertexWeight=roadVertexTintAmount*(roadInverseVertexAlpha?1.0-packedAlpha:vec4(1.0));
    c0=tintRoadLayer(c0,tint,sectorWeight.x,vertexTint*roadVertexTintScale.x,vertexWeight.x);
    c1=tintRoadLayer(c1,tint,sectorWeight.y,vertexTint*roadVertexTintScale.y,vertexWeight.y);
    c2=tintRoadLayer(c2,tint,sectorWeight.z,vertexTint*roadVertexTintScale.z,vertexWeight.z);
    c3=tintRoadLayer(c3,tint,sectorWeight.w,vertexTint*roadVertexTintScale.w,vertexWeight.w);
  }else if(terrainHasTint){
    vec3 tint=texture(terrainTint,materialUV).rgb;
    c0=mix(c0,clamp(c0*tint*terrainTintScale.x,0.0,1.0),terrainTintAmount.x);
    c1=mix(c1,clamp(c1*tint*terrainTintScale.y,0.0,1.0),terrainTintAmount.y);
    c2=mix(c2,clamp(c2*tint*terrainTintScale.z,0.0,1.0),terrainTintAmount.z);
    c3=mix(c3,clamp(c3*tint*terrainTintScale.w,0.0,1.0),terrainTintAmount.w);
  }
  bool inRange=1.0<gl_FragCoord.w*${roadDetailFarDepth}.0;
  vec3 d0=vec3(.5),d1=vec3(.5),d2=vec3(.5),d3=vec3(.5);
  if(roadHasDetail){
    // The native gate uses perspective clip W, in forward-view units.
    d0=roadDetailSample(terrainNormals[0],uv0*vec2(roadDetailU.x,roadDetailV.x),weights.x,inRange);
    d1=roadDetailSample(terrainNormals[1],uv1*vec2(roadDetailU.y,roadDetailV.y),weights.y,inRange);
    d2=roadDetailSample(terrainNormals[2],uv2*vec2(roadDetailU.z,roadDetailV.z),weights.z,inRange);
    d3=roadDetailSample(terrainNormals[3],uv3*vec2(roadDetailU.w,roadDetailV.w),weights.w,inRange);
    c0*=roadDetailGain(d0.b,weights.x,roadDetailStrength.x);
    c1*=roadDetailGain(d1.b,weights.y,roadDetailStrength.y);
    c2*=roadDetailGain(d2.b,weights.z,roadDetailStrength.z);
    c3*=roadDetailGain(d3.b,weights.w,roadDetailStrength.w);
  }
  vec2 b0=vec2(0.0),b1=vec2(0.0),b2=vec2(0.0),b3=vec2(0.0);
  bool baseNormals=false;
#if STREET_TERRAIN_DETAIL
  baseNormals=roadHasBaseNormals;
  if(baseNormals){
    b0=(texture(waterBackdrop,uv0).rg*2.0-1.0)*roadBaseNormalStrength.x;
    b1=(texture(terrainDetailMaps[0],uv1).rg*2.0-1.0)*roadBaseNormalStrength.y;
    b2=(texture(terrainDetailMaps[1],uv2).rg*2.0-1.0)*roadBaseNormalStrength.z;
    b3=(texture(terrainDetailMaps[2],uv3).rg*2.0-1.0)*roadBaseNormalStrength.w;
  }
#endif
  bool detailNormals=roadHasDetail&&inRange&&any(greaterThan(roadDetailNormalStrength,vec4(0.0)));
  if(baseNormals||detailNormals){
    float distanceFade=detailNormals?clamp((${roadDetailFarDepth}.0-1.0/gl_FragCoord.w)/
      (${roadDetailFarDepth}.0-${roadDetailNearDepth}.0),0.0,1.0):0.0;
    vec4 fade=roadDetailNormalStrength*distanceFade;
    vec3 n0=roadNormalDirection(d0.rg,weights.x,fade.x,b0);
    vec3 n1=roadNormalDirection(d1.rg,weights.y,fade.y,b1);
    vec3 n2=roadNormalDirection(d2.rg,weights.z,fade.z,b2);
    vec3 n3=roadNormalDirection(d3.rg,weights.w,fade.w,b3);
    vec3 secondary=n0*weights.x*(1.0-roadPrimaryLayers.x)+n1*weights.y*(1.0-roadPrimaryLayers.y)+
      n2*weights.z*(1.0-roadPrimaryLayers.z)+n3*weights.w*(1.0-roadPrimaryLayers.w);
    vec3 primary=n0*weights.x+n1*weights.y+n2*weights.z+n3*weights.w-secondary;
    vec3 blendedNormal=terrainNormalInWorld(primary,terrainTangent,normal)+
      terrainNormalInWorld(secondary,terrainSecondaryTangent,normal);
    if(dot(blendedNormal,blendedNormal)>1e-8)normal=normalize(blendedNormal);
  }
  vec3 blended=c0*weights.x+c1*weights.y+c2*weights.z+c3*weights.w;
  if(roadProjectedDetail!=0.0){
    float average=dot(weights,vec4(roadLayerMean(roadColors[0],uv0,roadColorReference.x),
      roadLayerMean(roadColors[1],uv1,roadColorReference.y),roadLayerMean(roadColors[2],uv2,roadColorReference.z),
      roadLayerMean(roadColors[3],uv3,roadColorReference.w)));
    const vec3 luminance=vec3(0.2126,0.7152,0.0722);
    float detail=clamp(dot(blended,luminance)/max(0.01,average),0.45,1.8);
    vec2 atlasUV=(world.xy-groundAtlas.xy)/${CELL}.0;
    vec3 sector=linearColor(texture(materialColor,clamp(vec2(atlasUV.x,1.0-atlasUV.y),0.0,1.0)).rgb);
    // A missing texture mask leaves only the authored vertex contribution.
    blended=clamp(sector*mix(1.0,detail,roadProjectedDetail<0.0?roadWeights.a:1.0),0.0,1.0);
  }
  return srgbColor(blended);
}
vec3 applyTerrainTint(vec3 base,vec3 tint,float mode,float scale,float amount){
  vec3 scaled=tint*scale;
  vec3 recolored=mode==1.0?clamp(scaled*base,0.0,1.0):scaled*dot(base,vec3(0.2125,0.7154,0.0721));
  return mix(base,recolored,amount);
}
vec3 unpackTerrainNormal(vec2 rg,float strength){
  vec2 xy=(rg*2.0-1.0)*strength;
  return normalize(vec3(xy,sqrt(max(0.0001,1.0-dot(xy,xy)))));
}
vec3 terrainNormalInWorld(vec3 direction,vec4 frame,vec3 normal){
  vec3 tangent=frame.xyz-normal*dot(frame.xyz,normal);
  if(dot(tangent,tangent)<0.000001)return normal*direction.z;
  tangent=normalize(tangent);
  vec3 bitangent=cross(tangent,normal)*sign(frame.w);
  return tangent*direction.x+bitangent*direction.y+normal*direction.z;
}
float terrainLayerDetail(sampler2D source,vec2 uv){
  // The mip bias makes the contrast converge to neutral at a distance.
  const vec3 luminance=vec3(0.2126,0.7152,0.0722);
  float fine=dot(linearColor(texture(source,uv).rgb),luminance);
  float coarse=dot(linearColor(texture(source,uv,${terrainProjectedDetailMipBias}.0).rgb),luminance);
  return (fine+${terrainProjectedDetailFloor})/(coarse+${terrainProjectedDetailFloor})-1.0;
}
vec3 terrainColor(inout vec3 normal){
  vec3 mask=terrainUsesVertexWeights?roadWeights.rgb:texture(roadMask,terrainMaskUV3?terrainThirdUV:materialUV).rgb;
  vec4 weights=vec4(mask,max(0.0,1.0-dot(mask,vec3(1.0))));
  if(terrainBlendsVertexWeights){
    float residual=max(0.0,1.0-dot(roadWeights.rgb,vec3(1.0)));
    weights=mix(weights,vec4(roadWeights.rgb,residual),roadWeights.a);
  }
  if(terrainNativeLocalBlend)weights=clamp(weights,0.0,1.0);
  vec4 detailWeights=weights/max(dot(weights,vec4(1.0)),${roadWeightDenominatorMinimum});
  vec2 uv=materialUV*roadPrimary.xy+roadPrimary.zw;
  vec4 secondary=terrainSecondaryLayers;
  vec2 uv0=mix(uv,roadSecondaryUV,secondary.x),uv1=mix(uv,roadSecondaryUV,secondary.y);
  vec2 uv2=mix(uv,roadSecondaryUV,secondary.z),uv3=mix(uv,roadSecondaryUV,secondary.w);
  vec2 packed0,packed1,packed2,packed3;
  if(terrainHasHeightLayers){
    packed0=texture(terrainHeights[0],uv0).rg;packed1=texture(terrainHeights[1],uv1).rg;
    packed2=texture(terrainHeights[2],uv2).rg;packed3=texture(terrainHeights[3],uv3).rg;
    // The upload packs authored blue and alpha into RG.
    vec4 h=vec4(packed0.r,packed1.r,packed2.r,packed3.r);
    weights=clamp(weights*max(vec4(${roadHeightMinimumContribution}),(h-terrainHeightBias)*terrainHeightGain),0.0,1.0);
    weights/=max(max(max(weights.x,weights.y),max(weights.z,weights.w)),${roadWeightDenominatorMinimum});
    weights=pow(weights,roadPowers)-${roadWeightBaseline};
    if(terrainUsesVertexWeights||terrainNativeLocalBlend||terrainSectorHeightBlend){
      // The original denominator includes the zero-weight fifth lane.
      weights=clamp(weights/max(dot(weights,vec4(1.0))-${roadWeightBaseline},${roadWeightDenominatorMinimum}),0.0,1.0);
    }else{
      weights=max(vec4(0.0),weights);
      weights/=max(dot(weights,vec4(1.0)),${roadWeightDenominatorMinimum});
    }
  }else weights/=max(dot(weights,vec4(1.0)),${roadWeightDenominatorMinimum});
  if(terrainHasNormals&&dot(weights,weights)>0.0){
    vec3 flatNormal=vec3(0.0,0.0,1.0);
    vec3 n0=terrainNormalAvailable.x?unpackTerrainNormal(texture(terrainNormals[0],uv0).rg,terrainNormalStrength.x):flatNormal;
    vec3 n1=terrainNormalAvailable.y?unpackTerrainNormal(texture(terrainNormals[1],uv1).rg,terrainNormalStrength.y):flatNormal;
    vec3 n2=terrainNormalAvailable.z?unpackTerrainNormal(texture(terrainNormals[2],uv2).rg,terrainNormalStrength.z):flatNormal;
    vec3 n3=terrainNormalAvailable.w?unpackTerrainNormal(texture(terrainNormals[3],uv3).rg,terrainNormalStrength.w):flatNormal;
    if(terrainUsesVertexWeights||any(greaterThan(secondary,vec4(0.0)))){
      mat4x3 directions=mat4x3(n0,n1,n2,n3);
      vec4 secondaryWeights=weights*secondary;
      vec3 worldDirection=terrainNormalInWorld(directions*(weights-secondaryWeights),terrainTangent,normal);
      if(any(greaterThan(secondaryWeights,vec4(0.0))))
        worldDirection+=terrainNormalInWorld(directions*secondaryWeights,terrainSecondaryTangent,normal);
      if(dot(worldDirection,worldDirection)>0.000001)normal=normalize(worldDirection);
    }else{
      vec3 tangent=normalize(terrainTangent.xyz);
      vec3 bitangent=normalize(cross(tangent,normal))*sign(terrainTangent.w);
      vec3 direction=n0*weights.x+n1*weights.y+n2*weights.z+n3*weights.w;
      normal=normalize(tangent*direction.x+bitangent*direction.y+normal*direction.z);
    }
  }
  if(terrainProjectedDetail){
    // The projected atlas supplies the broad colors and crop-bed pattern.
    vec4 localDetail=vec4(terrainLayerDetail(roadColors[0],uv0),terrainLayerDetail(roadColors[1],uv1),
      terrainLayerDetail(roadColors[2],uv2),terrainLayerDetail(roadColors[3],uv3));
    // Height blending can hide the finer grains in a layer whose base color
    // is already present in the sector atlas. Weight detail by painted coverage.
    float gain=clamp(1.0+dot(localDetail,detailWeights),${terrainProjectedDetailGain.minimum},${terrainProjectedDetailGain.maximum});
    vec2 atlasUV=(world.xy-groundAtlas.xy)/${CELL}.0;
    vec3 sector=linearColor(texture(materialColor,clamp(vec2(atlasUV.x,1.0-atlasUV.y),0.0,1.0)).rgb);
    return srgbColor(clamp(sector*gain,0.0,1.0));
  }
  vec3 c0=texture(roadColors[0],uv0).rgb,c1=texture(roadColors[1],uv1).rgb;
  vec3 c2=texture(roadColors[2],uv2).rgb,c3=texture(roadColors[3],uv3).rgb;
  if(!terrainUsesVertexWeights&&!terrainNativeLocalBlend){
    c0=linearColor(c0);c1=linearColor(c1);c2=linearColor(c2);c3=linearColor(c3);
  }
  vec3 v0=c0,v1=c1,v2=c2,v3=c3;
  vec4 packedAlpha=vec4(packed0.g,packed1.g,packed2.g,packed3.g);
  if(terrainHasVertexTint){
    vec3 tint=linearColor(terrainVertexColor.rgb);
    vec4 amount=terrainVertexTintAmount;
    if(terrainVertexTintUsesAlpha)
      amount*=mix(packedAlpha,1.0-packedAlpha,terrainVertexTintInvertAlpha);
    v0=applyTerrainTint(c0,tint,terrainVertexTintMode.x,terrainVertexTintScale.x,amount.x);
    v1=applyTerrainTint(c1,tint,terrainVertexTintMode.y,terrainVertexTintScale.y,amount.y);
    v2=applyTerrainTint(c2,tint,terrainVertexTintMode.z,terrainVertexTintScale.z,amount.z);
    v3=applyTerrainTint(c3,tint,terrainVertexTintMode.w,terrainVertexTintScale.w,amount.w);
    if(terrainVertexTintBeforeSector){c0=v0;c1=v1;c2=v2;c3=v3;}
  }
  if(terrainHasTint){
    vec2 tintUV=terrainTintUVMode==3?terrainThirdUV:terrainTintUVMode==2?roadSecondaryUV:materialUV;
    if(terrainTintInset)tintUV=tintUV*(508.0/512.0)+2.0/512.0;
    vec3 tint=texture(terrainTint,tintUV).rgb;
    vec4 amount=terrainTintAmount;
    if(terrainTintUsesAlpha)amount*=packedAlpha;
    c0=applyTerrainTint(c0,tint,terrainTintMode.x,terrainTintScale.x,amount.x);
    c1=applyTerrainTint(c1,tint,terrainTintMode.y,terrainTintScale.y,amount.y);
    c2=applyTerrainTint(c2,tint,terrainTintMode.z,terrainTintScale.z,amount.z);
    c3=applyTerrainTint(c3,tint,terrainTintMode.w,terrainTintScale.w,amount.w);
  }
  if(terrainHasVertexTint){
    c0=mix(c0,v0,terrainVertexColor.a);
    c1=mix(c1,v1,terrainVertexColor.a);
    c2=mix(c2,v2,terrainVertexColor.a);
    c3=mix(c3,v3,terrainVertexColor.a);
  }
#if STREET_TERRAIN_DETAIL
  if(terrainLocalDetail){
    bool inRange=gl_FragCoord.w*${roadDetailFarDepth}.0>1.0;
    c0*=roadDetailGain(waterBackdrop,uv0*vec2(terrainDetailU.x,terrainDetailV.x),weights.x,terrainDetailStrength.x,inRange);
    c1*=roadDetailGain(terrainDetailMaps[0],uv1*vec2(terrainDetailU.y,terrainDetailV.y),weights.y,terrainDetailStrength.y,inRange);
    c2*=roadDetailGain(terrainDetailMaps[1],uv2*vec2(terrainDetailU.z,terrainDetailV.z),weights.z,terrainDetailStrength.z,inRange);
    c3*=roadDetailGain(terrainDetailMaps[2],uv3*vec2(terrainDetailU.w,terrainDetailV.w),weights.w,terrainDetailStrength.w,inRange);
  }
#endif
  return srgbColor(c0*weights.x+c1*weights.y+c2*weights.z+c3*weights.w);
}
vec3 atmosphere(vec3 direction){
  float elevation=clamp(direction.z,0.0,1.0);
  float alignment=max(dot(direction,sunDirection),0.0);
  vec3 sky=mix(horizonColor,zenithColor,pow(elevation,.42));
  return sky+sunlight*pow(alignment,20.0)*.16;
}
float valueNoise(vec2 p){
  vec2 cell=floor(p),f=fract(p);
  f=f*f*(3.0-2.0*f);
  return mix(mix(grain(vec3(cell,0.0)),grain(vec3(cell+vec2(1,0),0.0)),f.x),
    mix(grain(vec3(cell+vec2(0,1),0.0)),grain(vec3(cell+vec2(1),0.0)),f.x),f.y);
}
float cloudDensity(vec2 p){
  return valueNoise(p)*.54+valueNoise(p*2.07+8.2)*.26+
    valueNoise(p*4.13-3.6)*.13+valueNoise(p*8.27+2.3)*.07;
}
vec3 cloudyAtmosphere(vec3 direction,vec3 sky){
  if(direction.z<=.018||cloudCover<=0.0)return sky;
  vec2 p=direction.xy/(direction.z+.17)*2.25+vec2(7.6,4.2)+cloudObserver.xy*1.38;
  vec2 warp=vec2(valueNoise(p*.53),valueNoise(p*.47+4.8))-.5;
  p+=warp*1.22;
  float shape=cloudDensity(p)*.77+valueNoise(p*.59+31.0)*.23;
  float occluder=cloudDensity(p+sunDirection.xy*.27)*.77+valueNoise(p*.59+31.0)*.23;
  float densityBias=(cloudCover-.55)*.34;
  float opticalDepth=5.7*smoothstep(.43-densityBias,.73-densityBias,shape);
  float cover=(1.0-exp(-opticalDepth))*smoothstep(.018,.12,direction.z);
  float rim=smoothstep(-.08,.12,shape-occluder);
  vec3 radiance=skyLight*(.74+.16*rim)+sunlight*(.11+.35*rim)*exp(-opticalDepth*.12);
  vec3 cloud=srgbColor(radiance/(1.0+.27*radiance));
  cloud=mix(cloud,horizonColor,.28*(1.0-smoothstep(.05,.33,direction.z)));
  return mix(sky,cloud,cover*smoothstep(0.0,.2,cloudCover));
}
${atmosphericScattering}
float cloudVolumeNoise(vec3 p){
  vec3 cell=floor(p),f=fract(p);
  f=f*f*(3.0-2.0*f);
  float a=mix(mix(grain(cell),grain(cell+vec3(1,0,0)),f.x),
    mix(grain(cell+vec3(0,1,0)),grain(cell+vec3(1,1,0)),f.x),f.y);
  cell.z+=1.0;
  float b=mix(mix(grain(cell),grain(cell+vec3(1,0,0)),f.x),
    mix(grain(cell+vec3(0,1,0)),grain(cell+vec3(1,1,0)),f.x),f.y);
  return mix(a,b,f.z);
}
float cloudBillow(vec3 p){
#if STREET_CLOUD_NOISE
  if(hasCloudNoiseVolume){
    vec2 shape=textureLod(cloudNoiseVolume,p*.159,0.0).rg;
    return clamp(shape.r*.83+shape.g*.17-.065,0.0,1.0);
  }
#endif
  return cloudVolumeNoise(p);
}
float cloudVolume(vec3 position,float octaves){
  float altitude=(position.z-cloudLayer.x)/(cloudLayer.y-cloudLayer.x);
  if(altitude<=0.0||altitude>=1.0)return 0.0;
#if STREET_NATIVE_CLOUDS
  if(hasNativeClouds)return nativeCloudVolume(position,altitude,skyBake);
#endif
  vec2 plane=position.xy*1.38+vec2(7.2,4.2);
  vec2 curl=vec2(valueNoise(plane*.37+1.7),valueNoise(plane*.45+13.2))-.5;
  plane+=curl*2.3;
  vec2 rotated=vec2(dot(plane,vec2(.61,.79)),dot(plane,vec2(-.79,.61)));
  float masses=valueNoise(plane)*.72+valueNoise(rotated*1.81+9.4)*.28;
  float threshold=mix(.77,.34,smoothstep(0.0,1.0,cloudCover))-.03*cloudShape.x;
  float body=(masses-threshold)*3.65;
  if(body<-.36)return 0.0;
  vec3 p=vec3(rotated*1.38+curl*cloudShape.y,altitude*2.48+masses*1.12+11.6);
  float billows=dot(cloudNoiseWeights,vec3(cloudBillow(p),cloudBillow(p*2.11+7.8),
    octaves>2.0?cloudBillow(p*4.12-3.0):.5))/max(.01,dot(cloudNoiseWeights,vec3(1.0)));
  float height=mix(.31,.94,smoothstep(-.05,.62,body+(billows-.5)*.39));
  float envelope=smoothstep(0.0,.10,altitude)*
    (1.0-smoothstep(height*mix(.56,.66,cloudShape.x),height,altitude));
  float edge=body+(billows-.51)*mix(.78,.52,cloudShape.x)-altitude*altitude*.15;
#if STREET_CLOUD_NOISE
  if(hasCloudNoiseVolume){
    float erosion=cloudBillow(p*3.93+vec3(.2,6.5,11.7))-.47;
    edge+=erosion*mix(.28,.10,cloudShape.x);
    return envelope*smoothstep(.032,.20+cloudShape.w*.21,edge);
  }
#endif
  return envelope*smoothstep(.015,.26+cloudShape.w*.26,edge);
}
vec3 distantCloudAtmosphere(vec3 direction,vec3 sky){
  if(skyHdr)return encodeSkyRadiance(cloudyAtmosphere(direction,displaySkyRadiance(sky)));
  return cloudyAtmosphere(direction,sky);
}
vec3 volumeAtmosphere(vec3 direction){
  vec3 sky=scatterClearSky(direction,atmosphere(direction));
  if(direction.z<=.004||cloudCover<=0.0||cloudLayer.z<=0.0||cloudObserver.z>=cloudLayer.y)return sky;
  // Cloud altitudes and ray distances use kilometres. Curvature keeps the
  // integration stable through the horizon where a planar layer diverges.
  float elevation=direction.z,radius=cloudLayer.w+cloudObserver.z;
  float lower=max(0.0,cloudLayer.x-cloudObserver.z);
  float upper=cloudLayer.y-cloudObserver.z;
  float tangent=radius*elevation;
  float base=2.0*radius*lower/(sqrt(tangent*tangent+2.0*radius*lower)+tangent);
  float top=2.0*radius*upper/(sqrt(tangent*tangent+2.0*radius*upper)+tangent);
  // A horizon ray crosses much more cloud than a ray looking up. Above the
  // resolvable path length, fade to continuous haze instead of marching
  // widely spaced slices through the same cloud.
  float span=top-base;
  float resolved=1.0-smoothstep(9.0,17.0,span);
  if(resolved<=0.0)return distantCloudAtmosphere(direction,sky);
  float stepSize=min(.184,span/10.0);
  float jitter=valueNoise(direction.xy*127.0+direction.z*13.0);
  int stepLimit=96;
#if STREET_NATIVE_CLOUDS
  if(hasNativeClouds){
    stepSize=span/ceil(clamp(span/.100,16.0,144.0));
    jitter=.5;
    stepLimit=144;
  }
#endif
  float t=base+stepSize*mix(.09,.91,jitter);
  float transmittance=1.0;
  vec3 scatter=vec3(0.0);
  float phase=.72+.28*pow(max(0.0,dot(direction,sunDirection)),3.0);
  for(int i=0;i<stepLimit;i++){
    if(t>=top)break;
    vec3 p=cloudObserver+direction*t;
    p.z+=t*t*(1.0-elevation*elevation)/(2.0*radius);
    float density=cloudVolume(p,3.0)*cloudLayer.z;
    if(density>.003){
      float lightColumn=cloudVolume(p+sunDirection*.18,2.0)+.65*cloudVolume(p+sunDirection*.47,2.0);
      float shade=exp(-lightColumn*(1.8+cloudShape.z*2.5)-density*.50);
      // The wider component approximates light scattered back into dense
      // cloud from the surrounding air and adjacent cloud volumes.
      float multiple=exp(-lightColumn*.68-density*.21);
      float above=smoothstep(cloudLayer.x,cloudLayer.y,p.z);
      vec3 ambient=mix(vec3(dot(skyLight,vec3(.2126,.7152,.0722))),skyLight,.45);
      vec3 radiance=ambient*(.71+.22*above)+sunlight*(.04+.43*shade*phase+.19*multiple);
#if STREET_CLOUD_NOISE
      if(hasCloudNoiseVolume){
        float powder=1.0-exp(-density*2.9);
        radiance=ambient*(.73+.24*above)+sunlight*(.043+.51*shade*phase*(.7+.3*powder)+.23*multiple);
      }
#endif
      vec3 light=srgbColor(radiance/(1.0+.31*radiance));
      light=mix(light,horizonColor,1.0-exp(-t*.014));
      float opacity=1.0-exp(-density*min(stepSize,top-t+stepSize*.5)*3.35);
      scatter+=(skyHdr?encodeSkyRadiance(light):light)*opacity*transmittance;
      transmittance*=1.0-opacity;
      if(transmittance<.015)break;
    }
    t+=stepSize;
  }
  vec3 volume=mix(sky,sky*transmittance+scatter,smoothstep(0.0,.2,cloudCover));
  return resolved<1.0?mix(distantCloudAtmosphere(direction,sky),volume,resolved):volume;
}
vec3 filteredSky(vec3 direction,float mip){
#if STREET_SKY
  if(hasSkyEnvironment){
    vec2 uv=vec2(atan(direction.y,direction.x)*(0.5/3.14159265)+.5,sqrt(max(0.0,direction.z)));
    // Explicit level sampling avoids a derivative discontinuity at the longitude seam.
    vec3 sky=textureLod(skyEnvironment,uv,mip).rgb;
#if STREET_SKY_BLEND
    if(previousSkyAmount>0.0)sky=mix(sky,textureLod(previousSkyEnvironment,uv,mip).rgb,previousSkyAmount);
#endif
    return sky;
  }
#endif
  return cloudyAtmosphere(direction,atmosphere(direction));
}
vec3 environmentColor(vec3 direction,float mip){
  vec3 sky=filteredSky(direction,mip);
  return skyHdr?displaySkyRadiance(sky):sky;
}
${streetWebglSkyIrradianceSampling}
vec2 unpackWaterSlope(vec4 field){
  // The original BC3 normal field stores its components in alpha and green.
  return hasAuthoredWaterBump?(field.ag-vec2(.4713,.6260))*1.47:(field.rg*255.0-128.0)/127.0;
}
${streetAerialHazeShader("glsl")}
${streetSolarTransmittanceShader("glsl")}
float atmosphereHaze(float distance){
  float surfaceZ=cameraAltitude+(world.z-eye.z);
  return aerialHaze(distance,cameraAltitude,surfaceZ,fogProfile,hazeAirProfile);
}
vec3 surfaceAlbedo(vec3 diffuse){
  if(material!=${nativeCanopyMaterial}.0)return diffuse;
  float amount=clamp((viewDepth-octaDiffuseRamp.x)*octaDiffuseRamp.y,0.0,1.0);
  return diffuse*mix(vec3(1.0),octaDiffuseTint,amount);
}
float cloudSunVisibility(vec3 position){
#if STREET_CLOUD_SHADOWS
  if(hasCloudShadows){
    float altitude=cameraAltitude+position.z-eye.z;
    vec2 projected=(position.xy+waterOrigin-sunDirection.xy*altitude/max(${streetCloudShadow.minimumSunElevation},sunDirection.z))*.001;
    vec2 uv=(projected-cloudShadowRegion.xy)/cloudShadowRegion.z;
    float edge=min(min(uv.x,1.0-uv.x),min(uv.y,1.0-uv.y));
    if(edge>0.0){
      float fade=smoothstep(0.0,${streetCloudShadow.fadeUv},edge)*(1.0-smoothstep(cloudLayer.x,cloudLayer.y,altitude*.001));
      return mix(1.0,texture(cloudShadowMask,uv).r,cloudShadowAlpha*fade);
    }
  }
#endif
  return 1.0;
}
#if STREET_SHADOWS
float nearShadowSample(vec3 uv,float layer,vec4 axisX,vec4 axisZ,vec3 normal){
  float texel=2.0/(length(axisX.xyz)*float(textureSize(shadowDepth,0).x));
  float grazing=1.0-max(0.0,dot(normal,sunDirection));
  float bias=texel*mix(${streetShadowReceiver.nearFacingBiasTexels},${streetShadowReceiver.nearGrazingBiasTexels},grazing)*length(axisZ.xyz)*.5;
  // The depth sampler already filters the four texels around this point.
  // Sampling only the corners farther out skips a one-texel caster.
  return texture(shadowDepth,vec4(uv.xy,layer,uv.z-bias));
}
#endif
float sunVisibility(vec3 position,vec3 normal){
  float cloud=cloudSunVisibility(position);
#if STREET_SHADOWS
  vec4 nearPoint=vec4(position+normal*${streetShadowReceiver.nearNormalOffsetMeters},1.0);
  vec3 uv=vec3(dot(nearPoint,shadowX),dot(nearPoint,shadowY),dot(nearPoint,shadowZ))*.5+.5;
  float edge=min(min(uv.x,1.0-uv.x),min(uv.y,1.0-uv.y));
  float nearBlend=sunShadows&&uv.z>0.0&&uv.z<1.0?smoothstep(${streetShadowReceiver.nearBlendInnerUv},${streetShadowReceiver.nearBlendOuterUv},edge):0.0;
  float farVisibility=1.0;
#if STREET_DISTANT_SHADOWS
  if((nearBlend<.999||shadowPreviousWeight>0.0)&&sunDistantShadows){
    vec4 point=vec4(position+normal*${streetShadowReceiver.distantNormalOffsetMeters},1.0);
    vec3 outer=vec3(dot(point,distantShadowX),dot(point,distantShadowY),dot(point,distantShadowZ))*.5+.5;
    float border=min(min(outer.x,1.0-outer.x),min(outer.y,1.0-outer.y));
    if(border>${streetShadowReceiver.distantBlendInnerUv}&&outer.z>0.0&&outer.z<1.0){
      outer.z-=mix(${streetShadowReceiver.distantGrazingDepthBias},${streetShadowReceiver.distantFacingDepthBias},max(0.0,dot(normal,sunDirection)));
      farVisibility=mix(1.0,texture(distantShadowDepth,outer),
        smoothstep(${streetShadowReceiver.distantBlendInnerUv},${streetShadowReceiver.distantBlendOuterUv},border)*${streetShadowReceiver.distantMaximumWeight});
    }
  }
#endif
  float current=farVisibility;
  if(nearBlend>0.0)current=mix(farVisibility,nearShadowSample(uv,shadowLayer,shadowX,shadowZ,normal),nearBlend);
  if(sunShadows&&shadowPreviousWeight>0.0){
    vec3 previous=vec3(dot(nearPoint,shadowPreviousX),dot(nearPoint,shadowPreviousY),dot(nearPoint,shadowPreviousZ))*.5+.5;
    float border=min(min(previous.x,1.0-previous.x),min(previous.y,1.0-previous.y));
    float coverage=previous.z>0.0&&previous.z<1.0?smoothstep(${streetShadowReceiver.nearBlendInnerUv},${streetShadowReceiver.nearBlendOuterUv},border):0.0;
    float prior=farVisibility;
    if(coverage>0.0)
      prior=mix(farVisibility,nearShadowSample(previous,1.0-shadowLayer,shadowPreviousX,shadowPreviousZ,normal),coverage);
    current=mix(current,prior,smoothstep(0.0,1.0,shadowPreviousWeight));
  }
  return cloud*current;
#endif
  return cloud;
}
void main(){
  if(interiorClipEdgeCount>0){
    vec2 point=gl_FragCoord.xy*interiorClipScale-1.0;
    bool inside=true,visible=false;
    for(int i=0;i<interiorClipEdgeCount;i++){
      vec4 edge=interiorClipEdges[i];
      inside=inside&&dot(edge.xyz,vec3(point,1.0))>=-${interiorClipEdgeTolerance};
      if(edge.w>0.0){
        if(inside){visible=true;break;}
        inside=true;
      }
    }
    if(!visible)discard;
  }
  if(!skyPass&&vegetationCoverage<1.0){
    float threshold=fract(${streetVegetationDither.scale}*fract(dot(gl_FragCoord.xy,vec2(${streetVegetationDither.x},${streetVegetationDither.y}))));
    if(vegetationCoverage<=threshold)discard;
  }
  if(waterReflectionPass){
    if(world.z<waterReflectionPlane)discard;
    vec4 diffuse=useMaterial?sampleWorldMaterial(materialUV):vec4(.42,.45,.47,1.0);
    if(alphaLayer==2&&diffuse.a<${reflectionSettings.alphaCutout})discard;
    vec3 face=cross(dFdx(world),dFdy(world));
    vec3 n=normalize(dot(surfaceNormal,surfaceNormal)>.001?surfaceNormal:face);
    vec3 light=surfaceAmbient(n)+surfaceSunlight(world.z)*(max(0.0,dot(n,sunDirection))*cloudSunVisibility(world));
    vec3 radiance=linearColor(surfaceAlbedo(diffuse.rgb))*light;
    radiance=srgbColor(radiance/(1.0+.24*radiance));
    color=vec4(mix(radiance,horizonColor,atmosphereHaze(length(eye-world))),1.0);
    return;
  }
  if(skyPass){
#if STREET_CLOUD_SHADOWS
    if(cloudShadowBake){
      vec2 ground=cloudShadowRegion.xy+(skyPoint*.5+.5)*cloudShadowRegion.z;
      float thickness=cloudLayer.y-cloudLayer.x;
      float density=0.0;
      for(int i=0;i<${streetCloudShadow.samples};i++){
        float altitude=cloudLayer.x+(float(i)+.5)*thickness/${streetCloudShadow.samples}.0;
        vec2 xy=ground+sunDirection.xy*altitude/max(${streetCloudShadow.minimumSunElevation},sunDirection.z);
        density+=cloudVolume(vec3(xy,altitude),2.0);
      }
      float transmission=exp(-density*cloudLayer.z*thickness*.42/max(${streetCloudShadow.minimumSunElevation},sunDirection.z));
      color=vec4(transmission,0.0,0.0,1.0);
      return;
    }
#endif
#if STREET_SKY
    if(skyBake){
      vec2 uv=skyPoint*.5+.5;
      float a=(uv.x-.5)*6.2831853,z=uv.y*uv.y;
      vec3 direction=vec3(vec2(cos(a),sin(a))*sqrt(max(0.0,1.0-z*z)),z);
      color=vec4(volumeAtmosphere(direction),1.0);
      return;
    }
#endif
    vec2 screen=skyPoint*vec2(aspect,1.0)/projectionScale;
    vec3 direction=normalize(vec3(heading*(pitch.x-screen.y*pitch.y)+
      vec2(heading.y,-heading.x)*screen.x,pitch.y+screen.y*pitch.x));
    vec3 sky=environmentColor(direction,0.0)+sunlight*.65*smoothstep(.99985,.99994,dot(direction,sunDirection));
    color=vec4(sky,1.0);
    return;
  }
  if(material==72.0){color=vec4(1.0,0.58,0.77,0.43);return;}
  if(alphaLayer==1&&frontOnlyDecal&&gl_FrontFacing==(mirroredInstance!=0))discard;
  if(material==${streetNavigationStyle.materialId}.0){color=vec4(${streetNavigationStyle.color.join(",")},1.0);return;}
  if(material==${streetSkylineMaterial.distant}.0&&max(abs(world.x-eye.x),abs(world.y-eye.y))<${streetHorizon.toFixed(1)})discard;
  if(material==${localWaterMaterial}||material==${oceanWaterMaterial}){
    if(waterDepthOnly){color=vec4(0.0);return;}
    vec2 p=world.xy+waterOrigin;
    vec2 east=vec2(.63,.29),north=vec2(-.36,.84);
    float distance=length(eye-world),detail=1.0-smoothstep(${streetWaterWave.nearMeters}.0,${streetWaterWave.farMeters}.0,distance);
    vec2 footprint=fwidth(p),slope=vec2(0.0);
    vec2 wideWaves=p*.0412+vec2(-.042,-.023)*waterTime;
    vec2 fineWaves=vec2(dot(p,vec2(.65,.76)),dot(p,vec2(-.76,.65)))*.171+vec2(.121,.042)*waterTime;
    vec2 wideDx=dFdx(wideWaves),wideDy=dFdy(wideWaves),fineDx=dFdx(fineWaves),fineDy=dFdy(fineWaves);
    float phase=0.0,crossPhase=0.0,wavePatch=.5;
    if(detail>0.0){
      phase=dot(p,east)-waterTime*1.35+1.3*sin(dot(p,vec2(-.071,.097)));
      crossPhase=dot(p,north)+waterTime*.93+1.1*sin(dot(p,vec2(.113,.063)));
      if(lightingEnabled){
        phase+=2.2*sin(dot(p,vec2(.164,.131))+.29*waterTime);
        crossPhase+=1.8*sin(dot(p,vec2(-.103,.179))-.24*waterTime);
      }
      vec2 bands=vec2(dot(footprint,abs(east)),dot(footprint,abs(north)));
      vec2 ripple=vec2(cos(phase),cos(crossPhase))*(1.0-smoothstep(vec2(.30),vec2(1.5),bands));
      slope=east*ripple.x*.12+north*ripple.y*.10;
      if(lightingEnabled){
        wavePatch=valueNoise(p*.162+vec2(12.8,8.0));
        if(hasWaveTexture){
          // The same unit carries terrain tint in opaque draws. Gradients
          // project the periodic slope field to the current pixel footprint.
          vec4 broad=textureGrad(terrainTint,wideWaves,wideDx,wideDy);
          vec4 fine=textureGrad(terrainTint,fineWaves,fineDx,fineDy);
          vec2 primary=unpackWaterSlope(broad),secondary=unpackWaterSlope(fine);
          secondary=vec2(dot(secondary,vec2(.65,-.76)),dot(secondary,vec2(.76,.65)));
          slope=slope*.26+primary*.63+secondary*mix(.28,.49,wavePatch);
        }
        if(material==${oceanWaterMaterial}){
          vec2 a=vec2(${primaryWaterWave}),b=vec2(${secondaryWaterWave});
          slope+=(a*${streetWaterWave.primaryHeight}*cos(dot(p,a)-waterTime*${streetWaterWave.primarySpeed})+b*${streetWaterWave.secondaryHeight}*cos(dot(p,b)-waterTime*${streetWaterWave.secondarySpeed}))*
            smoothstep(.4,2.5,materialUV.x);
        }
      }
    }
    slope*=detail;
    if(lightingEnabled){
      if(hasWaveTexture){
        // Blend longer, differently oriented wave groups as short waves
        // leave the pixel footprint. Never magnify an unresolved sine.
        vec2 rotation=vec2(.527,.850);
        vec2 offshore=vec2(dot(p,rotation),dot(p,vec2(-rotation.y,rotation.x)))*.0147+
          vec2(.023,-.012)*waterTime;
        vec2 offshoreDx=vec2(dot(dFdx(p),rotation),dot(dFdx(p),vec2(-rotation.y,rotation.x)))*.0147;
        vec2 offshoreDy=vec2(dot(dFdy(p),rotation),dot(dFdy(p),vec2(-rotation.y,rotation.x)))*.0147;
        vec2 slow=unpackWaterSlope(textureGrad(terrainTint,offshore,offshoreDx,offshoreDy));
        vec2 swell=vec2(dot(slow,vec2(rotation.x,-rotation.y)),dot(slow,rotation));
        float resolved=1.0-.74*smoothstep(1.1,6.0,length(footprint));
        slope+=swell*mix(.18,.34,1.0-detail)*resolved;
        if(detail<.82){
          vec2 broad=unpackWaterSlope(textureGrad(terrainTint,wideWaves,wideDx,wideDy));
          slope+=broad*(1.0-detail)*.19*resolved;
        }
      }
      slope*=waveStrength;
    }
#if STREET_OCEAN_WAVES
    if(hasOceanWaves&&material==${oceanWaterMaterial}){
      vec2 dx=dFdx(p),dy=dFdy(p);
      slope=vec2(0.0);
      for(int band=0;band<${streetOceanSpectrum.bands};band++){
        float length=oceanBandLengths[band];
        vec3 at=vec3(p/length,float(band));
        vec2 first=textureGrad(oceanWaves0,at,dx/length,dy/length).rg;
        vec2 next=textureGrad(oceanWaves1,at,dx/length,dy/length).rg;
        slope+=mix(first,next,oceanPhaseBlend);
      }
    }
#endif
    vec3 normal=normalize(vec3(-slope,1.0));
    vec3 view=normalize(eye-world);
    vec3 reflected=reflect(-view,normal);
    float fresnel=pow(1.0-clamp(dot(normal,view),0.0,1.0),4.0);
    bool previewBed=pauseMapOpticalDepth&&materialUV.y>0.0;
    float depth=material==${oceanWaterMaterial}?materialUV.x
      :(previewBed?max(materialUV.x,0.0):${streetWaterOpticalDepth.inlandFallbackMeters});
#if STREET_REFRACTION
    bool waterHasBottom=!waterBackdropNeedsBottom;
    if(hasWaterSceneDepth&&material==${oceanWaterMaterial}&&depth<26.0&&gl_FragCoord.y<waterViewport.y){
      float sampled=texelFetch(roadColors[2],ivec2(gl_FragCoord.xy),0).r;
      float plane=sceneDistance(gl_FragCoord.z);
      float actual=(sceneDistance(sampled)-plane)*(eye.z-world.z)/max(plane,.01);
      waterHasBottom=waterHasBottom||(sampled<1.0&&actual>0.0);
      if(sampled<1.0&&actual>=.025&&actual<max(depth*1.8,depth+3.0)){
        float correction=1.0-smoothstep(10.0,24.0,depth);
        depth=mix(depth,actual,correction*.80);
      }
    }
#endif
    float depthFootprint=fwidth(depth);
    vec3 water=mix(vec3(.12,.60,.54),vec3(.045,.23,.34),smoothstep(0.0,18.0,depth));
    vec3 sky=mix(vec3(.56,.71,.79),vec3(.24,.47,.68),clamp(reflected.z,0.0,1.0));
    water=mix(water,sky,.88*fresnel);
    vec3 sun=lightingEnabled?sunDirection:normalize(vec3(-.4,.5,.8));
    float glint=pow(max(0.0,dot(reflected,sun)),72.0);
    vec3 glare=vec3(1.0,.88,.65);
    float opacity=mix(.18,.99,smoothstep(0.0,15.0,depth));
    if(lightingEnabled){
      vec3 through=refract(-view,normal,1.0/1.333);
      float opticalDepth=depth/max(.28,-through.z);
      float absorption=1.0-exp(-opticalDepth*.163);
      float shelf=1.0-smoothstep(3.0,25.0,depth);
      vec3 tint=mix(vec3(.008,.070,.196),vec3(.019,.277,.145),shelf);
      vec3 extinction=mix(vec3(.218,.145,.121),vec3(.335,.123,.181),shelf);
      float nativeOptics=0.0;
      vec3 nativeAbsorption=vec3(absorption);
      vec3 inlandScatter=vec3(0.0);
      vec2 opticsUV=vec2(p.x-waterOpticsBounds.x,waterOpticsBounds.y-p.y)/max(waterOpticsBounds.zw,vec2(1.0));
      bool useInlandAtlas=archivedInlandMedium&&material==${localWaterMaterial};
      if(hasWaterOptics&&(material==${oceanWaterMaterial}||useInlandAtlas)&&all(greaterThanEqual(opticsUV,vec2(0.0)))&&all(lessThanEqual(opticsUV,vec2(1.0)))){
        // These original atlases carry per-metre spectral coefficients.
        vec3 nativeExtinction=textureLod(roadColors[0],opticsUV,0.0).rgb;
        vec3 nativeScattering=textureLod(roadMask,opticsUV,0.0).rgb;
        if(hasWaterTileRegion){
          vec2 uv=vec2(p.x-waterTileBounds.x,waterTileBounds.y-p.y)/waterTileBounds.zw;
          // The stock resolve blends to the broad atlas over the outer fifth
          // of the window's normalized half-extent on either axis.
          vec2 fromCenter=abs(2.0*uv-1.0);
          float weight=1.0-smoothstep(.8,1.0,max(fromCenter.x,fromCenter.y));
          if(weight>0.0){
            vec3 localExtinction=textureLod(terrainHeights[0],uv,0.0).rgb;
            float valid=smoothstep(.0005,.01,min(localExtinction.r,min(localExtinction.g,localExtinction.b)));
            nativeExtinction=mix(nativeExtinction,localExtinction,weight*valid);
            nativeScattering=mix(nativeScattering,textureLod(roadColors[3],uv,0.0).rgb,weight*valid);
          }
        }
        if(min(nativeExtinction.r,min(nativeExtinction.g,nativeExtinction.b))>.0005){
          vec2 edge=min(opticsUV,1.0-opticsUV);
          nativeOptics=smoothstep(0.0,64.0,min(edge.x*waterOpticsBounds.z,edge.y*waterOpticsBounds.w));
          // The generated seabed lacks the game's wet material shading.
          // Keep an attenuation floor for it while retaining native chromatic
          // differences and letting stronger authored turbidity raise it.
          float density=dot(nativeExtinction,vec3(.2126,.7152,.0722));
          vec3 coastalExtinction=max(extinction*.72,nativeExtinction*max(1.0,.162/density));
          float authoredTint=nativeOptics*mix(.40,.92,smoothstep(1.0,8.0,depth));
          vec3 sourceTint=clamp(nativeScattering/nativeExtinction,0.0,1.0);
          float diffuseGain=1.0+.66*smoothstep(8.0,18.0,depth);
          if(useInlandAtlas){
            inlandScatter=sourceTint*(1.0-exp(-opticalDepth*nativeExtinction));
          }else{
            tint=mix(tint,sourceTint*diffuseGain,authoredTint);
            nativeAbsorption=mix(nativeAbsorption,1.0-exp(-opticalDepth*coastalExtinction),nativeOptics);
            extinction=mix(extinction,coastalExtinction,nativeOptics);
          }
        }
      }
      float cosine=clamp(dot(normal,view),0.0,1.0);
      float reflection=.0204+.9796*pow(1.0-cosine,5.0);
      reflection*=mix(.37,1.0,smoothstep(-.25,.05,reflected.z));
      reflection=min(reflection,.86);
      float sunlit=sunVisibility(world,vec3(0.0,0.0,1.0));
      vec3 incidentSunlight=surfaceSunlight(world.z);
      vec3 skyIncident=skyLight;
#if STREET_SKY_IRRADIANCE
      if(skyIrradianceOffset>=0)skyIncident=bakedDiffuseSky(vec3(0.0,0.0,1.0));
#endif
      vec3 incident=skyIncident*.70+incidentSunlight*.59*mix(.46,1.0,sunlit);
      vec3 scatter=tint*incident;
      // Grazing transmission lights suspended material across the coastal shelf.
      vec3 grazing=incidentSunlight*sunlit*shelf*(1.0-cosine)*(1.0-cosine)*.042*(1.0-nativeOptics);
      scatter+=grazing;
      vec3 medium=scatter*nativeAbsorption;
      if(useInlandAtlas&&nativeOptics>0.0)
        medium=mix(tint*absorption,inlandScatter,nativeOptics)*incident+grazing*absorption;
      vec3 bounced=normalize(mix(reflected,reflect(-view,vec3(0.0,0.0,1.0)),.36));
      vec3 skyReflection=filteredSky(bounced,2.0);
      vec3 reflectedSky=skyHdr?skyReflection:linearColor(skyReflection);
#if STREET_REFLECTION
      if(hasWaterReflection&&material==${oceanWaterMaterial}){
        vec3 d=vec3(world.xy,waterReflectionPlane)-waterReflectionEye;
        vec2 forward=waterReflectionAngles.xy,right=vec2(forward.y,-forward.x);
        float ahead=dot(d.xy,forward);
        float viewDepth=ahead*waterReflectionAngles.z+d.z*waterReflectionAngles.w;
        float up=d.z*waterReflectionAngles.z-ahead*waterReflectionAngles.w;
        vec2 uv=.5+.5*vec2(dot(d.xy,right),up)*waterReflectionProjection/max(.01,viewDepth);
        uv+=vec2(dot(right,slope),dot(forward,slope))*(.042+.054*detail);
        // The distorted ray can cover several reflection texels at grazing angles.
        vec2 dx=dFdx(uv),dy=dFdy(uv);
        float edge=min(min(uv.x,1.0-uv.x),min(uv.y,1.0-uv.y));
        if(viewDepth>.01&&edge>0.0&&reflection>.025&&distance<620.0){
          vec4 scene=textureGrad(waterReflection,uv,dx,dy);
          float weight=scene.a*smoothstep(0.0,.058,edge)*(1.0-smoothstep(380.0,620.0,distance));
          reflectedSky=mix(reflectedSky,linearColor(scene.rgb/max(.01,scene.a)),weight*.91);
        }
      }
#endif
      vec3 halfway=normalize(view+sunDirection);
      float lobe=max(dot(halfway,normal),0.0);
      // Broaden the glint where the pixel footprint can no longer resolve short waves.
      float fineGlint=detail*(1.0-smoothstep(.07,.55,length(footprint)));
      float glitter=(pow(lobe,20.0)*mix(.067,.033,shelf)+pow(lobe,52.0)*mix(.175,.125,shelf)+
        pow(lobe,180.0)*mix(.25,.57,wavePatch)*fineGlint)*
        sunlit*max(0.0,sunDirection.z);
      opacity=1.0-(1.0-absorption)*(1.0-reflection);
      vec3 added=medium*(1.0-reflection)+reflectedSky*reflection+incidentSunlight*glitter;
      if(material==${oceanWaterMaterial}&&detail>.01&&depth>.13&&depth<7.0&&sunDirection.z>.15){
        vec2 projected=p+sunDirection.xy*depth/max(.33,sunDirection.z);
        float a=dot(projected,vec2(1.28,1.61))-waterTime*2.1;
        float b=dot(projected,vec2(-1.55,1.11))+waterTime*1.9;
        float caustic=pow(.5+.5*cos(a+sin(b)*1.5)*cos(b+sin(a)*1.3),8.0);
        float visible=(1.0-smoothstep(.3,2.0,length(footprint)))*smoothstep(.13,.55,depth)*exp(-depth*.48);
        added+=incidentSunlight*caustic*visible*sunlit*(1.0-reflection)*.028;
      }
#if STREET_REFRACTION
      if(hasWaterBackdrop&&waterHasBottom&&material==${oceanWaterMaterial}&&depth<20.0&&gl_FragCoord.y<waterViewport.y){
        vec2 right=vec2(heading.y,-heading.x);
        vec2 distortion=vec2(dot(slope,right),dot(slope,heading))*
          (min(depth,5.0)*2.8*detail/(1.0+distance*.035));
        vec2 size=vec2(textureSize(waterBackdrop,0));
        vec2 center=gl_FragCoord.xy;
        vec2 bent=clamp(center+distortion,vec2(.5),waterViewport-.5);
        vec3 straight=texture(waterBackdrop,center/size).rgb;
        vec3 bottom=texture(waterBackdrop,bent/size).rgb;
        if(hasWaterSceneDepth){
          float front=sceneDistance(texelFetch(roadColors[2],ivec2(bent),0).r);
          if(front+.08<sceneDistance(gl_FragCoord.z))bottom=straight;
        }
        // Hold onto the local color across strong opaque edges.
        bottom=mix(bottom,straight,smoothstep(.15,.41,length(bottom-straight)));
        // The opaque seabed is lit as if it were dry. Attenuate both the
        // visible path through water and the illumination reaching that sand.
        float illuminationDepth=depth/max(.38,sunDirection.z);
        vec3 transmitted=exp(-(opticalDepth+.72*illuminationDepth)*extinction);
        float lookup=1.0-smoothstep(14.0,20.0,depth);
        // Wet sediment loses diffuse surface reflection. Keep the texture
        // and reduce its dry specular color over a narrow waterline blend.
        float wet=smoothstep(.10,1.20,depth);
        vec3 wetAlbedo=mix(vec3(1.0),vec3(.23,.44,.40),wet);
        vec3 refracted=added+linearColor(bottom)*wetAlbedo*transmitted*(1.0-reflection);
        vec3 base=added+linearColor(straight)*(1.0-opacity);
        water=srgbColor(mix(base,refracted,lookup));
        opacity=1.0;
      }else
#endif
      water=srgbColor(added/max(opacity,.035));
      glare=vec3(0.0);
      glint=0.0;
    }
    water+=glare*glint*.5*detail;
    float shore=material==${oceanWaterMaterial}?(1.0-smoothstep(.05,.60,depth))*detail:0.0;
    float foam=shore*smoothstep(.42,.88,sin(phase)*sin(crossPhase))*.38;
    if(lightingEnabled&&material==${oceanWaterMaterial}&&depth<4.3&&detail>0.0){
      // Shoaling crests follow bathymetry, with broken edges from the
      // shorter wave field. Stop drawing crests when they become subpixel.
      float phaseDepth=depth*2.95+1.36*(wavePatch-.5)+1.10*valueNoise(p*.041)+.38*sin(dot(p,vec2(.38,.13))+waterTime*.4);
      float crest=sin(phaseDepth-waterTime*2.1);
      float wave=(1.0-smoothstep(.08,.41,depthFootprint))*smoothstep(.65,.97,crest);
      float breaking=smoothstep(.19,.67,depth)*(1.0-smoothstep(1.65,3.5,depth));
      float lacing=.26+.74*smoothstep(-.43,.70,sin(phase*.82)*cos(crossPhase*1.61));
      if(hasWaterFoam){
        vec2 foamUV=p*.089+vec2(-.025,.009)*waterTime;
        vec4 authored=textureGrad(roadColors[1],foamUV,wideDx*(.089/.0412),wideDy*(.089/.0412));
        lacing=mix(lacing,smoothstep(.22,.85,authored.r*.68+authored.a*.32),.82);
      }
      foam=max(foam,wave*breaking*lacing*detail*.58);
    }
    water=mix(water,vec3(.81,.93,.89),foam);
    float haze=lightingEnabled?atmosphereHaze(distance):smoothstep(900.0,3700.0,distance);
    float opacityBoost=lightingEnabled?foam:max(max(.92*fresnel,glint*.65),foam);
    // The opaque destination already includes haze along the view ray.
    float opacityHaze=lightingEnabled&&material!=${oceanWaterMaterial}?0.0:haze;
    opacity=mix(opacity,1.0,max(opacityBoost,opacityHaze));
    color=vec4(mix(water,lightingEnabled?horizonColor:vec3(.54,.67,.75),haze),opacity);
    return;
  }
  vec3 face=cross(dFdx(world),dFdy(world));
  vec3 n=normalize(dot(surfaceNormal,surfaceNormal)>0.001?surfaceNormal:face);
  vec3 toward=normalize(eye-world);
  vec3 base=vec3(0.62,0.55,0.45);
  if(material==65.0)base=vec3(0.47,0.56,0.35);
  else if(material==66.0||material==${standardPaletteMaterial}.0)base=vec3(0.72,0.60,0.47);
  else if(material==68.0)base=vec3(0.34,0.35,0.36);
  else if(material==${unresolvedVehiclePaintMaterial}.0)base=vec3(${unresolvedVehiclePaintSrgb});
  else if(material==${streetSkylineMaterial.distant}.0||material==${streetSkylineMaterial.aggregate}.0)base=vec3(0.49,0.53,0.55);
  else if(material==73.0)base=vec3(0.46,0.45,0.42);
  else if(material==${streetOverviewLandMaterial}.0){
    if(overviewCoveredCells!=0u){
      const int side=${overviewTerrainTileSize / CELL};
      ivec2 cell=ivec2(floor((world.xy+waterOrigin)/${CELL}.0))&ivec2(side-1);
      if((overviewCoveredCells&(1u<<uint(cell.y*side+cell.x)))!=0u)discard;
    }
    base=terrainVertexColor.a==${streetOverviewAlbedoColorMarker}.0?srgbColor(terrainVertexColor.rgb)
      :mix(vec3(0.53,0.49,0.39),vec3(0.43,0.49,0.34),abs(n.z));
  }
  else if(material==77.0)base=vec3(.17,.22,.24);
  else if(material==78.0)base=vec3(.48,.46,.43);
  else if(material==${nativePaletteMaterial}.0||material==${nativeRegionTintMaterial}.0)base=srgbColor(terrainVertexColor.rgb);
  else if(material==${streetOverviewSeabedMaterial}.0){
    float grainWeight=1.0-smoothstep(8.0,65.0,length(world-eye));
    base=vec3(.53,.51,.39)+(grain(floor(world*5.0))-.5)*.12*grainWeight;
  }
  else if(material>=40.0)base=mix(vec3(0.29,0.35,0.21),vec3(0.58,0.47,0.35),clamp((world.z+4.0)*0.10,0.0,1.0));
  else if(material>=32.0)base=vec3(0.72,0.62,0.55);
  else if(material>=16.0)base=vec3(0.53,0.56,0.57);
  else if(material==2.0||material==3.0||material==6.0||material==10.0)base=vec3(0.40,0.42,0.43);
  else if(material==7.0||material==9.0)base=vec3(0.68,0.49,0.31);
  if(!useMaterial&&(material==65.0||material==68.0||material==${streetOverviewLandMaterial}.0)&&aerialRect.z>0.0){
    vec2 uv=(vec2(world.x,-world.y)-aerialRect.xy)/aerialRect.zw;
    vec4 ground=texture(aerial,uv);
    float alpha=ground.a;
    if(aerialUsesOverview&&material!=${streetOverviewLandMaterial}.0)alpha*=smoothstep(.57,.82,ground.a);
    if(all(greaterThanEqual(uv,vec2(0.0)))&&all(lessThanEqual(uv,vec2(1.0))))
      base=mix(base,ground.rgb,alpha*(material==68.0?0.75:1.0));
  }
  if(terrainEnabled)base=terrainColor(n);
  if(hasDetailNormal){
    vec2 sampleRG=texture(terrainNormals[0],materialUV).rg;
    bool authored=detailNormalBumpiness.x>0.5;
    vec2 xy=authored?2.0*sampleRG-1.0:(sampleRG*255.0-128.0)/127.0;
    vec3 axis=terrainTangent.xyz-dot(terrainTangent.xyz,n)*n;
    if(dot(axis,axis)>0.000001&&terrainTangent.w!=0.0){
      vec3 tangent=normalize(axis);
      vec3 bitangent=cross(tangent,n)*sign(terrainTangent.w);
      float z=sqrt(max(0.0001,1.0-dot(xy,xy)));
      if(authored)xy*=detailNormalBumpiness.y;
      n=normalize(tangent*xy.x+bitangent*xy.y+n*z);
    }
  }
  float distance=length(world-eye);
  float shade=1.0;
  if(!lightingEnabled)shade=0.36+0.29*abs(dot(n,normalize(vec3(-0.4,0.5,0.8))))+
    0.31*abs(dot(n,toward))/(1.0+distance*0.05);
  if(!lightingEnabled&&material<64.0)
    shade+=(grain(floor(world*vec3(13.0,13.0,8.0)))-0.5)*0.09*(1.0-smoothstep(3.0,25.0,distance));
  float opacity=1.0;
  float atlasDisplacement=0.0;
  bool hasCanopyNormal=false;
  if(staticLayerState.x>0.0){
    vec2 uv0=materialUV,uv1=staticLayerDirtUV1?materialUV:terrainThirdUV;
    if(staticLayerMarch.x>0.0){
      vec2 dx=dFdx(materialUV),dy=dFdy(materialUV);
      float nv=dot(n,toward),incidence=abs(nv);
      float fade=clamp((distance-${streetPropParallaxStartMeters}.0)/${streetPropParallaxFadeMeters}.0,0.0,1.0);
      float steps=floor(${streetPropParallaxSteps}.0-${streetPropParallaxSteps - 1}.0*clamp(.2*incidence+.8*fade,0.0,1.0));
      float gate=clamp(4.0*(1.0-incidence),0.0,1.0)*(1.0-fade);
      vec3 axis=terrainTangent.xyz-dot(terrainTangent.xyz,n)*n;
      if(steps>1.0&&gate>0.0&&abs(nv)>1e-5&&dot(axis,axis)>1e-8&&terrainTangent.w!=0.0){
        vec3 tangent=normalize(axis);
        vec3 bitangent=cross(tangent,n)*sign(terrainTangent.w);
        vec2 ray=vec2(dot(tangent,toward),dot(bitangent,toward))*gate/nv;
        uv0+=marchPropHeight(roadColors[1],uv0,dx,dy,ray,steps,staticLayerMarch.x,staticLayerMarch.y);
        uv1+=marchPropHeight(roadColors[2],uv1,dx,dy,ray,steps,staticLayerMarch.z,staticLayerMarch.w);
      }
    }
    float control=dot(texture(roadColors[3],staticLayerControlUV0?uv0:uv1),staticLayerControlChannels);
    uv1=vec2(uv1.x,uv1.y-1.0)*staticLayerSecondaryScale+vec2(0.0,1.0);
    vec4 primary=texture(roadMask,uv0);
    vec4 secondary=texture(roadColors[0],uv1);
    float raw=clamp(terrainVertexColor.a*(1.0+control),0.0,1.0);
    float reciprocal=staticLayerState.x;
    float shaped=clamp(raw/max(${streetLayeredWeightFloor},reciprocal+(1.0-reciprocal)*raw),0.0,1.0);
    float weight=clamp(shaped*min(1.0,3.0*staticLayerState.y),0.0,1.0)*secondary.a;
    if(staticLayerNormals){
      vec3 normal0=unpackTerrainNormal(texture(terrainNormals[0],uv0).rg,1.0);
      vec3 normal1=unpackTerrainNormal(texture(terrainNormals[1],uv1).rg,1.0);
      n=normalize(terrainNormalInWorld(mix(normal0,normal1,weight),terrainTangent,n));
    }
    vec4 mask0=texture(roadColors[1],uv0),mask1=texture(roadColors[2],uv1);
    vec3 a=primary.rgb*mix(vec3(1.0),terrainVertexColor.rgb,mask0.a*staticLayerPaletteStrength.x);
    vec3 b=secondary.rgb*mix(vec3(1.0),terrainVertexColor.rgb,mask1.a*staticLayerPaletteStrength.y);
    float gain0=0.0,gain1=0.0;
    if(staticDetail0.z>0.0){
      vec2 uv=uv0*staticDetail0.xy;
      float detail=staticDetail0.w>0.0?propDetail(terrainHeights[0],uv,mask0.r):
        clamp(0.5+(texture(terrainHeights[0],uv).b-0.5)*mask0.r,0.0,1.0);
      gain0=staticDetail0.z*(2.0*detail-1.0);
    }
    if(staticDetail1.z>0.0){
      vec2 uv=uv1*staticDetail1.xy;
      float detail=staticDetail1.w>0.0?propDetail(terrainHeights[1],uv,mask1.r):
        clamp(0.5+(texture(terrainHeights[1],uv).b-0.5)*mask1.r,0.0,1.0);
      gain1=staticDetail1.z*(2.0*detail-1.0);
    }
    vec3 color=mix(a,b,weight)*(1.0+mix(gain0,gain1,weight));
    if(staticLayerDirt==2){
      vec4 dirt=texture(terrainHeights[2],terrainThirdUV);
      color=mix(color,dirt.rgb,decalOpacity*dirt.a);
    }else if(staticLayerDirt==1){
      vec4 dirt=texture(terrainHeights[2],materialUV);
      float amount=dirt.a*decalOpacity;
      float luma=dot(color,vec3(0.2125,0.7154,0.0721));
      vec3 faded=mix(color,vec3(luma),amount);
      vec3 overlay=mix(2.0*faded*dirt.rgb,1.0-2.0*(1.0-faded)*(1.0-dirt.rgb),
        greaterThan(dirt.rgb,vec3(0.5)));
      color=mix(color,overlay,amount);
    }
    base=srgbColor(color);
    shade=mix(1.0,shade,0.55);
  }else if(propLayerState.x>0.0&&propLayerAux>=0.0&&propParallaxMarch.x>0.0){
    base=srgbColor(propParallaxColor(n,toward,distance,terrainVertexColor.rgb));
    shade=mix(1.0,shade,0.55);
  }else if(propLayerState.x>0.0&&propLayerAux>=0.0){
    bool decal=alphaLayer==1;
    vec3 palette=terrainVertexColor.rgb;
    vec4 primary=texture(roadMask,materialUV);
    vec4 secondary=texture(roadColors[0],materialUV);
    float control=texture(roadColors[3],materialUV).b;
    float raw=clamp(terrainVertexColor.a*(1.0+(decal?control:propLayerAux*control)),0.0,1.0);
    float reciprocal=propLayerState.y;
    float shaped=clamp(raw/max(0.01,reciprocal+(1.0-reciprocal)*raw),0.0,1.0);
    float weight=decal?clamp(shaped*(propLayerAux<1.0?propLayerAux:0.1),0.0,1.0):
      clamp(shaped*min(1.0,3.0*propLayerAux),0.0,1.0)*secondary.a;
    vec3 a=primary.rgb*mix(vec3(1),palette,texture(roadColors[1],materialUV).a);
    vec3 b=secondary.rgb*mix(vec3(1),palette,texture(roadColors[2],materialUV).a);
    vec3 color=mix(a,b,weight);
    if(decal){
      // The low-opacity native path starts with the secondary color and
      // multiplies the first diffuse's alpha by the shaped blend weight.
      if(primary.a<0.025){
        color=b;
        primary.a*=weight;
      }
      vec4 dirt=texture(terrainHeights[1],terrainThirdUV);
      color=mix(color,dirt.rgb,propLayerDirtWeight*dirt.a);
      opacity=primary.a*decalOpacity;
    }
    base=srgbColor(color);
    shade=mix(1.0,shade,0.55);
  }else if(terrainEnabled){
    shade=mix(1.0,shade,0.55);
  }else if(roadEnabled){
    base=roadColor(n);
    shade=mix(1.0,shade,0.55);
  }else if(useMaterial){
    vec2 atlasUV=(world.xy-groundAtlas.xy)/${CELL}.0;
    atlasUV=clamp(vec2(atlasUV.x,1.0-atlasUV.y),0.0,1.0);
    vec3 atlasNormal;
    vec4 source=sampleWorldMaterial(groundAtlas.z>0.5?atlasUV:materialUV,lightingEnabled,atlasNormal,atlasDisplacement);
    hasCanopyNormal=dot(atlasNormal,atlasNormal)>1e-8;
    if(hasCanopyNormal)n=normalize(atlasNormal);
    if(twoLayerDecal)source=layeredDecal(source,materialUV);
    if(surfaceDecalReciprocal>0.0)source=surfaceDecal(source);
    if(surfacePaletteMode!=${surfacePaletteMode.disabled}){
      float mask=surfacePaletteMode==${surfacePaletteMode.constant}?0.0:
        surfacePaletteMode==${surfacePaletteMode.full}?1.0:1.0-surfacePaletteMaskScale*(1.0-texture(roadMask,materialUV).a);
      vec3 diffuse=linearColor(source.rgb);
      if(!gl_FrontFacing)diffuse=mix(diffuse,vec3(1),surfacePaletteBackBlend);
      vec3 tint=mix(vec3(1.0),terrainVertexColor.rgb,mask);
      if(surfacePaletteAlternate.a>0.0){
        float alternateWeight=surfacePaletteAlternate.a*smoothstep(0.5,1.0,1.0-mask);
        tint=mix(tint,linearColor(surfacePaletteAlternate.rgb),alternateWeight);
      }
      source.rgb=srgbColor(diffuse*tint);
    }
    if(material==${standardPaletteMaterial}.0)
      source.rgb=srgbColor(linearColor(source.rgb)*mix(vec3(1.0),terrainVertexColor.rgb,source.a));
    base=surfaceAlbedo(source.rgb);
    if(material==${nativePackedTintMaterial}.0&&terrainVertexColor.a>0.0){
      vec3 tint=mix(vec3(1.0),terrainVertexColor.rgb,terrainVertexColor.a);
      base=srgbColor(linearColor(base)*tint);
    }
    shade=mix(1.0,shade,0.55);
    if(alphaLayer==2){
      if(material==${nativeCanopyMaterial}.0&&cropImpostor.x>0.0){
        // Hold the ordered mask at a fixed phase so an idle camera stays still.
        ivec2 pixel=ivec2(gl_FragCoord.xy)%3;
        const float thresholds[9]=float[9](.1,.8,.5,.7,.4,.3,.6,.2,.9);
        float coverage=2.0*cropImpostor.w*cropHandoff*vegetationCoverage*max(0.0,source.a-cropImpostor.z);
        if(coverage<thresholds[pixel.y*3+pixel.x])discard;
      }else if(material==${nativeCanopyMaterial}.0&&canopySampleCoverage){
        opacity=clamp(2.0*source.a,0.0,1.0);
        if(opacity<=0.0)discard;
      }else if(source.a<${streetDiffuseCutoutAlpha})discard;
    }
    if(alphaLayer==1)opacity=source.a*decalOpacity;
  }
#if STREET_ROOMS
  vec3 roomColor;
  if(sampleStreetRoom(roomColor))base=srgbColor(roomColor);
#endif
  // The same slope can span detailed ground, a sector LOD and the elevation
  // fallback. Distance haze must agree across those material passes.
  float fog=material>=64.0?smoothstep(220.0,3600.0,distance):smoothstep(35.0,190.0,distance);
  vec3 shaded=base*shade;
  vec3 fogColor=vec3(.54,.67,.75);
  if(lightingEnabled){
    // Atlas normals describe the foliage volume, not the camera-facing card.
    if(!hasCanopyNormal&&dot(n,toward)<0.0)n=-n;
    vec3 ambient=surfaceAmbient(n);
    // Receive shadows at the sampled point on the canopy ray.
    float incidence=dot(n,sunDirection),sunlit=sunVisibility(world+toward*atlasDisplacement,n);
    vec3 incidentSunlight=surfaceSunlight(world.z);
    vec3 light=ambient+incidentSunlight*(max(0.0,incidence)*sunlit);
    if(foliageLighting&&alphaLayer==2){
      // Leaf cards pass a small amount of sunlight through their thin side.
      // Opaque wood still uses the ordinary material lighting.
      float backlight=max(0.0,-incidence)*smoothstep(${streetLeafBacklight.start},${streetLeafBacklight.end},dot(-toward,sunDirection));
      light+=incidentSunlight*vec3(${streetLeafBacklight.red},1.0,${streetLeafBacklight.blue})*(${streetLeafBacklight.strength}*backlight*sunlit);
    }
    vec3 lit=((material==${nativePaletteMaterial}.0||material==${nativeRegionTintMaterial}.0)?terrainVertexColor.rgb:linearColor(base))*light;
    if(material==77.0){
      vec3 bounced=reflect(-toward,n);
      float fresnel=.04+.53*pow(1.0-clamp(dot(n,toward),0.0,1.0),5.0);
      float skyness=smoothstep(-.22,.08,bounced.z);
      vec3 reflection=mix(groundLight*.36,linearColor(environmentColor(bounced,1.5)),skyness);
      lit=mix(lit,reflection,fresnel);
    }else if(material==78.0&&useMaterial){
      float night=1.0-smoothstep(-.14,.22,sunDirection.z);
      lit+=linearColor(base)*(.16+night*1.12);
    }
    shaded=srgbColor(lit/(1.0+.24*lit));
    fogColor=mix(horizonColor,zenithColor,.15*max(0.0,-toward.z));
    if(material>=64.0)fog=atmosphereHaze(distance);
  }
  color=vec4(mix(shaded,fogColor,fog),opacity);
}`;

export function streetProgram(gl: WebGL2RenderingContext, opaque = 0, skyIrradiance = false) {
  const units = gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS);
  const features = [
    ["STREET_SHADOWS", streetShadowUnit],
    ["STREET_SKY", streetSkyUnit],
    ["STREET_REFRACTION", streetWaterBackdropUnit],
    ["STREET_REFLECTION", streetWaterReflectionUnit],
    ["STREET_CLOUD_SHADOWS", streetCloudShadowUnit],
    ["STREET_CLOUD_NOISE", streetCloudNoiseUnit],
    ["STREET_NATIVE_CLOUDS", streetNativeCloudNoiseUnit],
    ["STREET_SKY_BLEND", streetPreviousSkyUnit],
    ["STREET_DISTANT_SHADOWS", streetDistantShadowUnit],
    ["STREET_ROOMS", streetRoomCubeUnit],
    ["STREET_TERRAIN_DETAIL", terrainDetailUnits[3]],
    ["STREET_OCEAN_WAVES", streetOceanWaveUnits[1]],
  ] as const;
  const defines =
    `#define STREET_SKY_IRRADIANCE ${Number(skyIrradiance)}\n` +
    features.map(([name, unit]) => `#define ${name} ${Number(units > unit)}\n`).join("");
  const eliminatePassBranches = (code: string) =>
    opaque === 1 || opaque === 2
      ? code.replace(
          /uniform bool (skyPass|waterReflectionPass|shadowPass);/g,
          "const bool $1=false;",
        )
      : code;
  let vertexSource = eliminatePassBranches(vertex);
  let fragmentSource = eliminatePassBranches(fragment);
  if (opaque === 2) {
    vertexSource = vertexSource.replace(
      `if(lightingEnabled&&material==${oceanWaterMaterial})`,
      "if(false)",
    );
    fragmentSource = fragmentSource.replace(
      `if(material==${localWaterMaterial}||material==${oceanWaterMaterial})`,
      "if(false)",
    );
  }
  const program = makeProgram(
    gl,
    vertexSource.replace(
      "#version 300 es\n",
      "#version 300 es\n" + "#define STREET_ROOMS " + Number(units > streetRoomCubeUnit) + "\n",
    ),
    fragmentSource.replace("#version 300 es\n", "#version 300 es\n" + defines),
  );
  if (program && skyIrradiance) bindStreetWebglSkyIrradianceBlock(gl, program);
  return program;
}
