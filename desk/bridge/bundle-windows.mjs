// Rebuild the redistributable USB driver from the package-lock pinned npm packages.
import { build } from 'esbuild'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root=dirname(fileURLToPath(import.meta.url)),out=join(root,'runtime')
await mkdir(out,{recursive:true})
const result=await build({
  absWorkingDir:root,entryPoints:['node_modules/serialport/dist/serialport.js'],
  outfile:join(out,'serialport.cjs'),bundle:true,platform:'node',format:'cjs',metafile:true,
  plugins:[{name:'windows-napi',setup(b){
    b.onResolve({filter:/^node-gyp-build$/},()=>({path:'binding',namespace:'desk'}))
    b.onLoad({filter:/.*/,namespace:'desk'},()=>({contents:"module.exports=()=>require('./win32-x64.node')"}))
    b.onResolve({filter:/^\.\/win32-x64\.node$/},args=>({path:args.path,external:true}))
  }}],
})
const packages=new Set(Object.keys(result.metafile.inputs).filter(n=>n.includes('node_modules/'))
  .map(n=>n.match(/^(.+?node_modules\/|node_modules\/)((?:@[^/]+\/)?[^/]+)/)[0]))
packages.add('node_modules/node-addon-api')
const licenses=[]
for(const p of [...packages].sort()){
  const metadata=JSON.parse(await readFile(join(root,p,'package.json'),'utf8'))
  let license
  for(const name of ['LICENSE','LICENSE.md','LICENSE.txt','license.md']){
    try{license=await readFile(join(root,p,name),'utf8');break}catch(e){if(e.code!=='ENOENT')throw e}
  }
  if(!license)throw Error('Missing license for '+p)
  licenses.push(metadata.name+' '+metadata.version+'\n'+license.trim())
}
await writeFile(join(out,'LICENSES.txt'),licenses.join('\n\n')+'\n')
await copyFile(join(root,'node_modules/@serialport/bindings-cpp/prebuilds/win32-x64/@serialport+bindings-cpp.node'),join(out,'win32-x64.node'))
