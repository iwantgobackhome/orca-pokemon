import manifest from '../../data/trainer-art.json' with { type: 'json' }

const jobs = new Map()
for (const [id, job] of Object.entries(manifest.jobs)) {
  for (const name of [job.className, ...(job.previousNames || [])]) jobs.set(name,id)
}
const frames = new Map(Object.entries(manifest.desk.frames)
  .sort((a,b)=>a[1].offset-b[1].offset).map(([path],index)=>[path,index]))
const named = new Map([...Object.entries(manifest.league), ...Object.entries(manifest.legends)])

export function trainerSnapshot(opponent, phase) {
  const fixed = named.has(opponent.id)
  const anonymous = opponent.mode === 'anonymous'
  const id = fixed ? opponent.id : anonymous ? 'anonymous' : jobs.get(opponent.className)
  if (!id) return null
  const name = opponent.name
  const last = Array.from(name).at(-1)?.codePointAt(0) ?? 0
  const particle = last>=0xac00 && last<=0xd7a3 && (last-0xac00)%28 ? '이' : '가'
  const title = ({gym:'관장',elite:'사천왕',champion:'챔피언'})[opponent.mode] || opponent.className
  const result = phase==='won' ? opponent.lines.defeat : phase==='lost' ? opponent.lines.victory : ''
  const trainer = {id,pose:(fixed || anonymous) && phase==='won'?'lose':'idle',
    challengeLine:anonymous?'어나니머스 요원 '+name+' 등장!':title+' '+name+particle+' 승부를 걸어왔다!',resultLine:result}
  if (!fixed) {
    // Panel and desk use the same FNV-1a over Unicode code points for rematches.
    let hash = 2166136261
    for (const c of name || opponent.id || id) hash=Math.imul(hash^c.codePointAt(0),16777619)
    trainer.variant=(hash>>>0)%3
  }
  return trainer
}

export function trainerFrames(trainer) {
  if (!trainer) return null
  const {id,variant,pose} = trainer
  let files
  if (named.has(id)) files=named.get(id).files
  else if (id==='anonymous' && manifest.anonymous?.anonymous.variants.includes(variant)) files=manifest.anonymous.anonymous.files
  else if (Object.hasOwn(manifest.jobs,id) && manifest.jobs[id].variants.includes(variant)) files=manifest.jobs[id].files
  else return null
  const index = path => frames.get(path.replace('{variant}',String(variant)))
  return {idle:index(files.idle),throw:index(files.throw),result:index(pose==='lose' && files.lose || files.idle)}
}
