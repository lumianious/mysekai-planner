import {Box3, Vector2, Vector3, LoadingManager} from 'three';
import {FBXLoader} from 'three/addons/loaders/FBXLoader.js';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';

function triangles(mesh, materialName, flipV=false) {
  const g=mesh.geometry, records=[], p=new Vector3(), uv=new Vector2();
  const n=g.index?.count ?? g.getAttribute('position').count;
  const materials=Array.isArray(mesh.material)?mesh.material:[mesh.material];
  const groups=Array.isArray(mesh.material)?g.groups:[{start:0,count:n,materialIndex:0}];
  for (const group of groups) {
    const mat=materials[group.materialIndex];
    for (let i=group.start;i<group.start+group.count;i+=3) {
      const vertices=[];
      for (let j=0;j<3;j++) {
        const index=g.index?.getX(i+j)??i+j;
        mesh.getVertexPosition(index,p).applyMatrix4(mesh.matrixWorld);
        const uvAttr=g.getAttribute('uv');
        if (uvAttr) uv.fromBufferAttribute(uvAttr,index);
        vertices.push({p:p.toArray(),uv:uvAttr?[uv.x,flipV?1-uv.y:uv.y]:null});
      }
      records.push({mat:materialName(mat),vertices});
    }
  }
  return records;
}

function matchTriangles(source,target) {
  const eps=1e-5, cell=1e-3, buckets=new Map();
  const centroid=t=>[0,1,2].map(d=>t.vertices.reduce((s,v)=>s+v.p[d]/3,0));
  const cellOf=t=>centroid(t).map(v=>Math.floor(v/cell));
  const key=(t,cc)=>[t.mat,...cc].join(',');
  for (const t of target) {
    const k=key(t,cellOf(t));
    if(!buckets.has(k)) buckets.set(k,[]);
    buckets.get(k).push(t);
  }
  let misses=0, maxPositionError=0, maxUvError=0, example;
  for(const t of source) {
    let found=false;
    const center=cellOf(t);
    outer: for(const x of [0,-1,1]) for(const y of [0,-1,1]) for(const z of [0,-1,1]) {
      const list=buckets.get(key(t,center.map((v,i)=>v+[x,y,z][i])));
      if(!list) continue;
      for(let idx=0;idx<list.length;idx++) {
        const cand=list[idx];
        for(let off=0;off<3;off++) {
          let pos=0,uv=0;
          for(let i=0;i<3;i++) {
            const a=t.vertices[i], b=cand.vertices[(i+off)%3];
            for(let d=0;d<3;d++) pos=Math.max(pos,Math.abs(a.p[d]-b.p[d]));
            if(a.uv&&b.uv) for(let d=0;d<2;d++) uv=Math.max(uv,Math.abs(a.uv[d]-b.uv[d]));
            else if(a.uv||b.uv) uv=Infinity;
          }
          if(pos<=eps&&uv<=eps) {
            maxPositionError=Math.max(pos,maxPositionError); maxUvError=Math.max(uv,maxUvError);
            list.splice(idx,1); found=true; break outer;
          }
        }
      }
    }
    if(!found) { misses++; example??={source:t,target:target[0]}; }
  }
  return {sourceTriangles:source.length,fbxTriangles:target.length,misses,maxPositionError,maxUvError,example};
}

export async function validate(job) {
  const {source,output}=job, receipt=await (await fetch(output+'/conversion.json')).json();
  const errors=[], manager=new LoadingManager();
  let loaded;
  const ready=new Promise(resolve=>{ loaded=resolve; });
  manager.onLoad=loaded; manager.onError=url=>errors.push(url);
  const fbx=await new FBXLoader(manager).setResourcePath(output+'/').loadAsync(output+'/model.fbx');
  await ready;
  const gltf=await new GLTFLoader().loadAsync(source);
  gltf.scene.updateMatrixWorld(true);fbx.updateMatrixWorld(true);
  const paths=new Map(), hidden=[], declared=new Set(receipt.nodes.filter(n=>n.inactive).map(n=>n.fbxName)), textures={},missingNodes=[],origins={};
  function visit(node,parent) {
    const path=[parent,node.name].filter(Boolean).join('/');
    if(node.name) {paths.set(node.name,path); origins[node.name]=node.getWorldPosition(new Vector3()).toArray();}
    if(declared.has(node.name)||node.name.toLowerCase().includes('mdl_shadow')) { hidden.push(path);node.visible=false; }
    if(node.isMesh) {
      for(const material of [].concat(node.material)) {
        const image=material.map?.image;
        textures[material.name]=image?.currentSrc?{file:decodeURIComponent(new URL(image.currentSrc).pathname.split('/').pop()),width:image.naturalWidth,height:image.naturalHeight}:null;
      }
    }
    for(const child of node.children) visit(child,path);
  }
  visit(fbx,'');
  for(const n of receipt.nodes) if(!paths.has(n.fbxName)) missingNodes.push(n.fbxName);
  const expected=receipt.export.materials.filter(m=>m.texture);
  const badTextures=expected.filter(m=>!textures[m.name]?.width||textures[m.name]?.file!==m.texture);
  const sourceTris=[], fbxTris=[], sourceVisible=[],fbxVisible=[];
  gltf.scene.traverse(node=>{
    const sourceIndex=gltf.parser.associations.get(node)?.nodes;
    if(sourceIndex===undefined)return;
    const native=receipt.nodes[sourceIndex];
    if(native.inactive||native.name.toLowerCase().includes('mdl_shadow')) node.visible=false;
  });
  gltf.scene.traverse(mesh=>{
    if(!mesh.isMesh)return;
    const tris=triangles(mesh,mat=>receipt.materials[gltf.parser.associations.get(mat)?.materials]?.fbxName??(mat.name||'DefaultMaterial'));
    let visible=true;
    mesh.traverseAncestors(node=>{if(!node.visible)visible=false;});
    for(const t of tris){
      sourceTris.push(t);
      if(visible&&mesh.visible)sourceVisible.push(t);
    }
  });
  fbx.traverse(mesh=>{if(mesh.isMesh)for(const t of triangles(mesh,mat=>mat.name,true))fbxTris.push(t);});
  let meshCount=0;
  fbx.traverseVisible(mesh=>{if(mesh.isMesh) {meshCount++;for(const t of triangles(mesh,mat=>mat.name,true))fbxVisible.push(t);}});
  const bounds=tris=>{const b=new Box3(); for(const t of tris)for(const v of t.vertices)b.expandByPoint(new Vector3(...v.p));return tris.length?{min:b.min.toArray(),max:b.max.toArray()}:null;};
  const parity=matchTriangles(sourceTris,fbxTris);
  const visibleParity=matchTriangles(sourceVisible,fbxVisible);
  const visibleBounds=bounds(fbxVisible);
  const finiteBounds=!!visibleBounds&&[...visibleBounds.min,...visibleBounds.max].every(Number.isFinite);
  const fileSizes=job.fileSizes??[];
  const fileSizesValid=fileSizes.length>0&&fileSizes.every(file=>Number.isFinite(file.size)&&file.size>0&&file.valid===true);
  const runtimeChecks={loadErrors:errors.length,missingNodes:missingNodes.length,badTextures:badTextures.length,
    finiteBounds,fileSizesValid,visibleMeshCount:meshCount};
  const runtimeValid=!errors.length&&!missingNodes.length&&!badTextures.length&&finiteBounds&&meshCount>0&&fileSizesValid;
  const exactParity=parity.sourceTriangles===parity.fbxTriangles&&!parity.misses&&
    visibleParity.sourceTriangles===visibleParity.fbxTriangles&&!visibleParity.misses;
  return {source,parity,visibleParity,exactParity,runtimeValid,runtimeChecks,fileSizes,hiddenNodes:hidden,nodeOrigins:origins,nodePaths:Object.fromEntries(paths),missingNodes,textures,badTextures,loadErrors:errors,
    allSourceBounds:bounds(sourceTris),allFbxBounds:bounds(fbxTris),bounds:visibleBounds,meshCount,sourceSkins:receipt.skins,
    fbxSkinnedMeshes:(()=>{let n=0;fbx.traverse(m=>{if(m.isSkinnedMesh)n++});return n})(),
    passed:runtimeValid&&exactParity};
}



\n
