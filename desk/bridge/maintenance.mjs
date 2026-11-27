import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath,pathToFileURL } from 'node:url'
import { tmpdir } from 'node:os'
import { basename,dirname,join } from 'node:path'

// The serial port is shared across checkouts. Older plugin builds watch only their module's URL.
const shared=join(tmpdir(),'orca-desk-usb-maintenance')
function legacyDir(url){
  return join(tmpdir(),'orca-desk-'+createHash('sha256').update(url).digest('hex').slice(0,20))
}
export async function claimMaintenance(){
  const dirs=new Set([shared,legacyDir(import.meta.url)])
  try{
    const {stdout}=await promisify(execFile)('git',['rev-parse','--path-format=absolute','--git-common-dir'],
      {cwd:dirname(fileURLToPath(import.meta.url)),windowsHide:true,timeout:2000})
    const common=stdout.trim()
    if(basename(common)==='.git')dirs.add(legacyDir(pathToFileURL(join(dirname(common),'desk','bridge','maintenance.mjs')).href))
  }catch{ /* A packaged plugin may have no Git checkout. */ }
  const token=process.pid+'-'+randomUUID(),files=[]
  const release=()=>Promise.all(files.map(file=>rm(file,{force:true})))
  try{
    for(const dir of dirs){
      await mkdir(dir,{recursive:true})
      const file=join(dir,token)
      await writeFile(file,'',{flag:'wx'});files.push(file)
    }
    return release
  }catch(error){await release();throw error}
}
export async function isMaintained(){
  return await hasClaim(shared) || await hasClaim(legacyDir(import.meta.url))
}
async function hasClaim(dir){
  let names
  try { names=await readdir(dir) } catch(e){if(e.code==='ENOENT')return false;throw e}
  for(const name of names){
    if(!/^\d+-[\da-f-]+$/.test(name))continue
    try {process.kill(Number(name.split('-')[0]),0);return true}
    catch(e){if(e.code!=='ESRCH')return true}
    await rm(join(dir,name),{force:true})
  }
  return false
}
