import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { claimMaintenance } from './maintenance.mjs'

const pio=process.env.PLATFORMIO_CLI || (process.platform==='win32'
  ?join(homedir(),'.platformio','penv','Scripts','pio.exe'):'pio')
const firmware=fileURLToPath(new URL('../firmware/',import.meta.url))
const release=await claimMaintenance()
try{
  await delay(2300)
  const proc=spawn(pio,['run','-d',firmware,'-t','upload',...process.argv.slice(2)],{stdio:'inherit',windowsHide:true})
  process.exitCode=await new Promise((resolve,reject)=>{
    proc.on('error',reject);proc.on('exit',code=>resolve(code??1))
  })
}finally{await release()}
