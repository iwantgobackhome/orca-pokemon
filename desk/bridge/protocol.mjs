import { crc32,deflateSync } from 'node:zlib'

export const T = { HELLO:1, FULL:2, PATCH:3, NEED:4, ART:5, THROW:6, RESULT:7, SHOT:8, PNGDATA:9, STATS:10, METRICS:11, TAP:12, CLOCK:13, STEP:15, BACKLIGHT:16, BACKLIGHT_ACK:17, FOCUS:18 }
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
function pngChunk(type,payload){
  const chunk=Buffer.alloc(payload.length+12)
  chunk.writeUInt32BE(payload.length);chunk.write(type,4,4,'ascii');payload.copy(chunk,8)
  chunk.writeUInt32BE(crc32(chunk.subarray(4,-4)),chunk.length-4)
  return chunk
}
export function screenshot(bytes) {
  const w=bytes.readUInt16LE(0), h=bytes.readUInt16LE(2)
  if (![240,480].includes(w) || h !== w || bytes.length%4) throw Error('잘못된 화면 크기')
  // RGB8 scanlines, each prefixed by the PNG "None" filter byte.
  const rows=Buffer.alloc(h*(1+3*w))
  let pixel=0,pos=0
  for (let i=4;i<bytes.length;i+=4) {
    const count=bytes.readUInt16LE(i), color=bytes.readUInt16LE(i+2)
    if (!count || pixel+count>w*h) throw Error('잘못된 화면 길이')
    const r=Math.round((color>>11)*255/31),g=Math.round(((color>>5)&63)*255/63),b=Math.round((color&31)*255/31)
    for (let n=0;n<count;n++,pixel++){
      if(pixel%w===0)pos++
      rows[pos++]=r;rows[pos++]=g;rows[pos++]=b
    }
  }
  if (pixel!==w*h) throw Error('화면 수신 중단')
  const header=Buffer.alloc(13)
  header.writeUInt32BE(w);header.writeUInt32BE(h,4);header[8]=8;header[9]=2
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),pngChunk('IHDR',header),
    pngChunk('IDAT',deflateSync(rows)),pngChunk('IEND',Buffer.alloc(0))])
}
