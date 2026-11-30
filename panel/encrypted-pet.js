'use strict';

// Match the bundle's motion palette to the shipped shiny idle strip.
async function petShinyPalette(member,original) {
  if (!member.shiny) return null;
  const strip=await loadBuddyImage(member.speciesId,'buddy.sprite','').catch(()=>null);
  if (!strip) return null;
  const canvas=document.createElement('canvas');
  canvas.width=original.width;canvas.height=208;
  const ctx=canvas.getContext('2d'); ctx.imageSmoothingEnabled=false;
  ctx.drawImage(strip,0,0,canvas.width,canvas.height);
  const shiny=ctx.getImageData(0,0,canvas.width,canvas.height).data, votes=new Map();
  const key=(r,g,b)=>(r<<16)|(g<<8)|b;
  for(let i=0;i<shiny.length;i+=4) {
    if(original.data[i+3]<128 || shiny[i+3]<128) continue;
    const base=key(...original.data.subarray(i,i+3)), color=key(...shiny.subarray(i,i+3));
    if(!votes.has(base)) votes.set(base,new Map());
    const counts=votes.get(base); counts.set(color,(counts.get(color) ?? 0)+1);
  }
  const palette=new Map();
  for(const [base,counts] of votes) {
    const best=Array.from(counts).sort((a,b)=>b[1]-a[1])[0][0];
    palette.set(base,[best>>16,(best>>8)&255,best&255]);
  }
  return palette;
}

// Orca's native pet importer reads a manifest and a static 8 × 9 animation atlas.
// Keep each distorted sample within its original cell so adjacent poses never bleed.
async function encryptedPetFiles(member) {
  const image=await loadBuddyImage(member.speciesId,'buddy.encryptedAtlas','');
  if (!image || image.naturalWidth!==1536 || image.naturalHeight!==1872) throw Error('펫 번들을 읽을 수 없어요.');
  const canvas=document.createElement('canvas');
  canvas.width=image.naturalWidth; canvas.height=image.naturalHeight;
  const ctx=canvas.getContext('2d');
  ctx.drawImage(image,0,0);
  const original=ctx.getImageData(0,0,canvas.width,canvas.height);
  const palette=await petShinyPalette(member,original);
  const result=ctx.createImageData(canvas.width,canvas.height);
  const seed=Array.from(member.uid).reduce((n,c)=>(Math.imul(n,31)+c.charCodeAt(0))>>>0,0);
  const quiet=buddyMotion.matches;
  for (let y=0;y<canvas.height;y++) {
    const cellY=y%208, sourceY=y-cellY+Math.floor(cellY/4)*4+2;
    const band=(Math.floor(cellY/8)*13+seed)%7;
    const shift=quiet ? 0 : band===0 ? -6 : band===2 ? 8 : 0;
    for (let x=0;x<canvas.width;x++) {
      const cellX=x%192, sample=Math.floor((cellX-shift)/4)*4+2;
      if (sample<0 || sample>=192) continue;
      const src=(sourceY*canvas.width+x-cellX+sample)*4, dst=(y*canvas.width+x)*4;
      if (!original.data[src+3]) continue;
      const rgb=palette?.get((original.data[src]<<16)|(original.data[src+1]<<8)|original.data[src+2]);
      for (let c=0;c<3;c++) {
        const channel=rgb ? rgb[c] : original.data[src+c];
        result.data[dst+c]=!quiet && band===2 ? 255-channel : channel;
      }
      result.data[dst+3]=original.data[src+3];
    }
  }
  ctx.putImageData(result,0,0);
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/webp',1));
  if (!blob || blob.type!=='image/webp') throw Error('펫 이미지를 저장할 수 없어요.');
  const id='orca-pokemon-locked-'+member.uid;
  const manifest={id,displayName:member.encrypted.name,description:'암호화된 동행 포켓몬',spritesheetPath:'spritesheet.webp'};
  const folder=id+'.codex-pet/';
  return petZip([[folder+'pet.json',new TextEncoder().encode(JSON.stringify(manifest))],
    [folder+'spritesheet.webp',new Uint8Array(await blob.arrayBuffer())]]);
}

// Standard ZIP STORE: the WebP payload is already compressed.
function petZip(entries) {
  const files=[], index=[];
  let offset=0;
  for (const [filename,bytes] of entries) {
    const name=new TextEncoder().encode(filename);
    let crc=0xffffffff;
    for (const byte of bytes) {
      crc^=byte;
      for(let bit=0;bit<8;bit++) crc=(crc>>>1)^((crc&1)?0xedb88320:0);
    }
    crc=(~crc)>>>0;
    const local=new Uint8Array(30+name.length), central=new Uint8Array(46+name.length);
    const l=new DataView(local.buffer), c=new DataView(central.buffer);
    l.setUint32(0,0x04034b50,true); l.setUint16(4,20,true);
    l.setUint16(12,33,true); // DOS epoch, 1980-01-01
    l.setUint32(14,crc,true); l.setUint32(18,bytes.length,true); l.setUint32(22,bytes.length,true);
    l.setUint16(26,name.length,true); local.set(name,30);
    c.setUint32(0,0x02014b50,true); c.setUint16(4,20,true); c.setUint16(6,20,true);
    c.setUint16(14,33,true);
    c.setUint32(16,crc,true); c.setUint32(20,bytes.length,true); c.setUint32(24,bytes.length,true);
    c.setUint16(28,name.length,true); c.setUint32(42,offset,true); central.set(name,46);
    files.push(local,bytes); index.push(central); offset+=local.length+bytes.length;
  }
  const end=new Uint8Array(22), e=new DataView(end.buffer);
  e.setUint32(0,0x06054b50,true); e.setUint16(8,entries.length,true); e.setUint16(10,entries.length,true);
  e.setUint32(12,index.reduce((sum,row)=>sum+row.length,0),true); e.setUint32(16,offset,true);
  return new Blob([...files,...index,end]).arrayBuffer();
}

let preparedPet=null;
function offerEncryptedPet(member,container) {
  const guide=document.createElement('details');
  guide.className='explainer';
  guide.innerHTML='<summary>Orca 동행 펫으로 가져오기</summary><p>번들을 저장하고 압축을 푼 뒤 Orca 애완동물 메뉴에서 pet.json을 가져오세요. 복호화하면 같은 메뉴에서 원래 펫을 선택하세요.</p><button type="button" disabled>펫 번들 준비 중</button>';
  container.append(guide);
  const button=guide.querySelector('button');
  guide.addEventListener('toggle',async()=>{
    if (!guide.open || !button.disabled) return;
    const key=[member.uid,member.speciesId,buddyMotion.matches].join('/');
    if (preparedPet?.key!==key) preparedPet={key,bytes:encryptedPetFiles(member)};
    try {
      const data=await preparedPet.bytes;
      button.textContent='암호화된 동행 펫 저장';button.disabled=false;
      button.onclick=async()=>{
        try { await window.orca.files.saveAs({suggestedName:'locked-'+member.uid+'.zip',mimeType:'application/zip',data}); }
        catch { button.textContent='다시 저장하기'; }
      };
    } catch { preparedPet=null;button.textContent='펫 파일을 읽지 못했어요'; }
  });
}
