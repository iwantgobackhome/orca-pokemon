import { crc32 } from 'node:zlib'
import { createRequire } from 'node:module'
const require=createRequire(import.meta.url)

export const T = { HELLO:1, FULL:2, PATCH:3, NEED:4, ART:5, THROW:6, RESULT:7, SHOT:8, PNGDATA:9, STATS:10, METRICS:11, TAP:12, CLOCK:13, STEP:15 }
const magic = Buffer.from('DBY1')
export function frame(type, seq, value = Buffer.alloc(0)) {
  const data = Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value))
  const header = Buffer.alloc(11)
  magic.copy(header); header[4] = type; header.writeUInt16LE(seq & 65535,5); header.writeUInt32LE(data.length,7)
  const tail = Buffer.alloc(4); tail.writeUInt32LE(crc32(data, crc32(header.subarray(4))))
  return Buffer.concat([header,data,tail])
}

export function decoder(accept) {
  let pending = Buffer.alloc(0)
  return chunk => {
    pending = Buffer.concat([pending,chunk])
    for (;;) {
      const start = pending.indexOf(magic)
      if (start < 0) { pending = pending.subarray(-3); return }
      pending = pending.subarray(start)
      if (pending.length < 11) return
      const size = pending.readUInt32LE(7)
      if (size > 1_000_000) { pending = pending.subarray(4); continue }
      if (pending.length < size + 15) return
      const data = pending.subarray(11,11+size)
      if (crc32(pending.subarray(4,11+size)) === pending.readUInt32LE(11+size)) {
        const type = pending[4], seq = pending.readUInt16LE(5)
        pending = pending.subarray(15+size)
        accept(type,seq,data)
      } else pending = pending.subarray(4)
    }
  }
}
export function screenshot(bytes) {
  const {PNG}=require('pngjs')
  const w=bytes.readUInt16LE(0), h=bytes.readUInt16LE(2)
  if (![240,480].includes(w) || h !== w || bytes.length%4) throw Error('잘못된 화면 크기')
  const png = new PNG({width:w,height:h})
  let pixel=0
  for (let i=4;i<bytes.length;i+=4) {
    const count=bytes.readUInt16LE(i), color=bytes.readUInt16LE(i+2)
    if (!count || pixel+count>w*h) throw Error('잘못된 화면 길이')
    const r=Math.round((color>>11)*255/31),g=Math.round(((color>>5)&63)*255/63),b=Math.round((color&31)*255/31)
    for (let n=0;n<count;n++,pixel++) png.data.writeUInt32BE(((r<<24)|(g<<16)|(b<<8)|255)>>>0,pixel*4)
  }
  if (pixel!==w*h) throw Error('화면 수신 중단')
  return PNG.sync.write(png)
}
