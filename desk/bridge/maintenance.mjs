import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// A short-lived CLI session borrows the port from this installation's worker.
const key=createHash('sha256').update(import.meta.url).digest('hex').slice(0,20)
const dir=join(tmpdir(),'orca-desk-'+key)
export async function claimMaintenance(){
  await mkdir(dir,{recursive:true})
  const file=join(dir,process.pid+'-'+randomUUID())
  await writeFile(file,'',{flag:'wx'})
  return ()=>rm(file,{force:true})
}
export async function isMaintained(){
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
