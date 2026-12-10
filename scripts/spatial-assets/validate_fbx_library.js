import {Box3, DoubleSide, LoadingManager, MeshStandardMaterial, TextureLoader} from 'three';
import {FBXLoader} from 'three/addons/loaders/FBXLoader.js';

function textureNames(texture) {
  const image=texture?.image;
  return [texture?.name,image?.currentSrc,image?.src].filter(value=>typeof value==='string');
}

function basename(value) {
  const name=value.split(/[\\/]/).pop()?.split('?')[0];
  return name?decodeURIComponent(name).toLowerCase():'';
}

function matchingImportedTexture(root, file) {
  const basename=file.split('/').pop()?.toLowerCase();
  if(!basename)return undefined;
  let match;
  root.traverse(node=>{
    if(match||!node.isMesh)return;
    const materials=Array.isArray(node.material)?node.material:[node.material];
    for(const material of materials){
      const map='map' in material?material.map:null;
      if(!map)continue;
      if(textureNames(map).some(name=>basenameForTexture(name)===basename)){match=map;return;}
    }
  });
  return match;
}

function basenameForTexture(value) {
  try{return basename(value);}catch{return '';}
}

function textureFile(texture) {
  const image=texture?.image;
  const name=image?.currentSrc||image?.src||texture?.name||'';
  return name?basenameForTexture(name):null;
}

function decodedImage(texture) {
  const image=texture?.image;
  const width=image?.naturalWidth??image?.width??0;
  const height=image?.naturalHeight??image?.height??0;
  return {width,height,loaded:width>0&&height>0&&image?.complete!==false};
}

async function validate(job) {
  const errors=[];
  const manager=new LoadingManager();
  const loaded=new Promise(resolve=>{manager.onLoad=resolve;});
  manager.onError=url=>errors.push(url);
  const root=await new FBXLoader(manager).setResourcePath(job.resourcePath).loadAsync(job.modelUrl);
  await Promise.race([
    loaded,
    new Promise((_,reject)=>setTimeout(()=>reject(new Error('External texture load timeout')),30000)),
  ]);
  root.updateMatrixWorld(true);
  const bindings=new Map(job.materials.map(binding=>[binding.name,binding]));
  const loadedTextures=new Map();
  const expectedFiles=[...new Set(job.materials.filter(binding=>binding.texture).map(binding=>binding.texture))];
  for(const file of expectedFiles){
    let texture=matchingImportedTexture(root,file);
    let source='fbx';
    if(!texture){
      source='manifest';
      try{texture=await new TextureLoader().loadAsync(`${job.resourcePath}${file}`);}
      catch(error){errors.push(`${file}: ${String(error)}`);}
    }
    if(texture)loadedTextures.set(file,{texture,source});
  }
  const assignments=[];
  root.traverse(node=>{
    if(!node.isMesh)return;
    const current=Array.isArray(node.material)?node.material:[node.material];
    const next=current.map(source=>{
      const binding=bindings.get(source.name);
      const file=binding?.texture;
      const texture=file?loadedTextures.get(file)?.texture:undefined;
      const sourceMaterial=source;
      const material=new MeshStandardMaterial({
        color:binding?.color??sourceMaterial.color,
        map:texture??sourceMaterial.map??null,
        opacity:binding?.opacity??sourceMaterial.opacity??1,
        alphaTest:binding?.alphaTest??sourceMaterial.alphaTest??0,
        transparent:binding?.transparent??sourceMaterial.transparent??((binding?.opacity??sourceMaterial.opacity??1)<1),
        side:binding?.side==='double'?DoubleSide:sourceMaterial.side,
        roughness:sourceMaterial.roughness??1,
        metalness:sourceMaterial.metalness??0,
      });
      material.name=source.name;
      const decoded=file?decodedImage(texture):null;
      assignments.push({material:material.name,expectedFile:file??null,actualFile:textureFile(material.map),
        textureSource:file?loadedTextures.get(file)?.source??null:null,
        textureLoaded:file?decoded?.loaded??false:null});
      source.dispose();
      return material;
    });
    node.material=Array.isArray(node.material)?next:next[0];
  });
  const bounds=new Box3().setFromObject(root);
  const finiteBounds=[...bounds.min.toArray(),...bounds.max.toArray()].every(Number.isFinite);
  let nodeCount=0, meshCount=0, skinnedMeshCount=0, triangleCount=0;
  const materialRows=assignments;
  const materialByName=new Map();
  const loadedTextureRows=[];
  root.traverse(node=>{
    nodeCount++;
    if(!node.isMesh)return;
    meshCount++;
    if(node.isSkinnedMesh)skinnedMeshCount++;
    const position=node.geometry.getAttribute('position');
    const indexCount=node.geometry.index?.count??position?.count??0;
    triangleCount+=Math.floor(indexCount/3);
    const materials=Array.isArray(node.material)?node.material:[node.material];
    for(const material of materials){
      if(!materialByName.has(material.name))materialByName.set(material.name,[]);
      materialByName.get(material.name).push(material);
    }
  });
  const badTextureBindings=[];
  for(const binding of job.materials.filter(row=>row.texture)){
    const candidates=materialByName.get(binding.name)||[];
    if(!candidates.some(material=>{
      const file=textureFile(material.map);
      return Boolean(decodedImage(material.map).loaded&&file===binding.texture);
    }))badTextureBindings.push({material:binding.name,expectedFile:binding.texture});
  }
  for(const [file,{texture,source}] of loadedTextures){
    const decoded=decodedImage(texture);
    loadedTextureRows.push({file,source,width:decoded.width,height:decoded.height,loaded:decoded.loaded});
  }
  const result={fixtureIds:job.fixtureIds,directory:job.directory,model:job.model,
    loaded:true,nodeCount,meshCount,skinnedMeshCount,triangleCount,finiteBounds,
    bounds:finiteBounds?{min:bounds.min.toArray(),max:bounds.max.toArray()}:null,
    errors,badTextureBindings,loadedTextures:loadedTextureRows,materials:materialRows};
  root.traverse(node=>{
    if(node.geometry)node.geometry.dispose();
    const materials=Array.isArray(node.material)?node.material:(node.material?[node.material]:[]);
    for(const material of materials){material.dispose();}
  });
  for(const {texture} of loadedTextures.values())texture.dispose();
  result.passed=errors.length===0&&badTextureBindings.length===0&&nodeCount>0&&meshCount>0&&finiteBounds;
  return result;
}

const results=[];
for(const job of window.JOBS){
  let result;
  for(let attempt=1;attempt<=2;attempt++){
    try{
      result=await validate(job);
      result.attempts=attempt;
      break;
    }catch(error){
      if(attempt===1&&String(error).includes('Failed to fetch')){
        await new Promise(resolve=>setTimeout(resolve,100));
        continue;
      }
      result={fixtureIds:job.fixtureIds,directory:job.directory,model:job.model,
        loaded:false,error:String(error),attempts:attempt,passed:false};
    }
  }
  results.push(result);
  await new Promise(resolve=>setTimeout(resolve,0));
}
await fetch('/results',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(results)});
