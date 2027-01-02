import {build} from 'esbuild';import fs from 'fs';
const bundle=async test=>{
  const contents=fs.readFileSync('main.js','utf8').replace('/*TEST*/',test?'window.__t={toggleFly,limit,get drive(){return drive},get mode(){return mode},get tiles(){return tiles},cast,V,input,step,locate,rebase,parsePlace,terrain,get kind(){return kind},get rig(){return rig},car,camera,set cam(v){cam=v;snapCam=true}};':'');
  const r=await build({stdin:{contents,resolveDir:'.'},bundle:true,minify:true,format:'esm',write:false,legalComments:'eof',target:'es2022'});
  return fs.readFileSync('index.src.html','utf8').replace('/*BUNDLE*/',()=>r.outputFiles[0].text.replace(/<\/script/gi,'<\\/script'));
};
fs.mkdirSync('dist',{recursive:true});
fs.writeFileSync('dist/index.html',await bundle(false));
fs.mkdirSync('.tmp',{recursive:true});
fs.writeFileSync('.tmp/test.html',await bundle(true));
