// production.py derives these maps from the shipped roster and its saved-game aliases.
globalThis.trainerArtUrl = (() => {
  // BEGIN GENERATED ROSTER
  const jobs = new Map([
    ["프론트엔드 개발자", "frontend"],
    ["iOS 개발자", "ios"],
    ["안드로이드 개발자", "android"],
    ["게임 클라이언트 개발자", "game-client"],
    ["게임 기획자", "game-client"],
    ["임베디드·펌웨어 개발자", "firmware"],
    ["로봇 정비사", "firmware"],
    ["열관리 엔지니어", "firmware"],
    ["접근성 엔지니어", "accessibility"],
    ["접근성 연구원", "accessibility"],
    ["게임 음향 프로그래머", "audio"],
    ["음향 프로그래머", "audio"],
    ["키보드 조립가", "keyboard"],
    ["백엔드 개발자", "backend"],
    ["야근하는 백엔드 개발자", "backend"],
    ["풀스택 개발자", "fullstack"],
    ["컴파일러 개발자", "compiler"],
    ["커널 해커", "kernel"],
    ["데이터베이스 관리자", "database"],
    ["백업 관리자", "database"],
    ["SRE / 온콜 엔지니어", "sre"],
    ["로그 수집가", "sre"],
    ["데브옵스 엔지니어", "devops"],
    ["클라우드 아키텍트", "cloud"],
    ["클라우드 설계자", "cloud"],
    ["네트워크 엔지니어", "network"],
    ["패킷 배달원", "network"],
    ["데이터 엔지니어", "data-engineer"],
    ["데이터 분석가", "data-engineer"],
    ["머신러닝 엔지니어", "ml"],
    ["보안 연구원", "security"],
    ["보안 담당자", "security"],
    ["버그 헌터", "bug-hunter"],
    ["버그 추적자", "bug-hunter"],
    ["QA 엔지니어", "qa"],
    ["테스트 장인", "qa"],
    ["오픈소스 메인테이너", "maintainer"],
    ["오픈소스 정원사", "maintainer"],
    ["코드 리뷰어", "reviewer"],
    ["테크 리드", "tech-lead"],
    ["최고기술책임자", "cto"],
    ["창업자", "founder"],
    ["레거시 유지보수 개발자", "legacy"],
    ["레거시 유지보수자", "legacy"],
    ["리팩터링 장인", "refactor"],
    ["개발 인턴", "intern"],
    ["새내기 인턴", "intern"],
    ["부트캠프 수강생", "bootcamp"],
    ["알고리즘 대회 참가자", "contest"],
    ["해커톤 참가자", "hackathon"],
    ["테크 블로거", "blogger"],
    ["문서 작가", "blogger"],
    ["인터페이스 디자이너", "designer"],
    ["픽셀 디자이너", "designer"],
    ["제품 매니저", "pm"],
  ])
  const named = new Map([
    ["gym-spout", "league"],
    ["gym-port", "league"],
    ["gym-cache", "league"],
    ["gym-stream", "league"],
    ["gym-flame", "league"],
    ["gym-thread", "league"],
    ["gym-clock", "league"],
    ["gym-merge", "league"],
    ["elite-stack", "league"],
    ["elite-index", "league"],
    ["elite-night", "league"],
    ["elite-router", "league"],
    ["champion-release", "league"],
    ["legend-torvalds", "legends"],
    ["legend-hopper", "legends"],
    ["legend-turing", "legends"],
    ["legend-carmack", "legends"],
    ["legend-hinton", "legends"],
    ["legend-lovelace", "legends"],
    ["legend-zuckerberg", "legends"],
    ["legend-satoshi", "legends"],
    ["legend-gates", "legends"],
    ["legend-ritchie", "legends"],
    ["legend-von-neumann", "legends"],
  ])
  // END GENERATED ROSTER

  // The first title for each job is its current roster name; later entries are save aliases.
  const roster = new Map()
  for (const [name, id] of jobs) if (!roster.has(id)) roster.set(id, name)
  globalThis.trainerJobs = roster
  return function trainerArtUrl(opponent, pose = 'idle') {
    if (opponent?.mode === 'friend' || opponent?.mode === 'hall') {
      const { job, variant } = opponent.look ?? {}
      if (!roster.has(job) || ![0, 1, 2].includes(variant)) return ''
      return '../sprites/trainers/jobs/' + job + '/v' + variant + '-' + (pose === 'throw' ? 'throw' : 'idle') + '.png'
    }
    const group = named.get(opponent?.id)
    if (group) {
      const frame = pose === 'lose' || pose === 'throw' ? pose : 'idle'
      return '../sprites/trainers/' + group + '/' + opponent.id + '/' + frame + '.png'
    }
    const anonymous = opponent?.className === '어나니머스'
    const job = anonymous ? 'anonymous' : jobs.get(opponent?.className)
    if (!job) return ''
    // IDs contain the date and difficulty. A named coworker keeps their appearance on a rematch.
    const identity = opponent.name || opponent.id || job
    let hash = 2166136261
    for (const character of identity) {
      hash = Math.imul(hash ^ character.codePointAt(0), 16777619)
    }
    const variant = (hash >>> 0) % 3
    if (anonymous) return '../sprites/trainers/anonymous/v' + variant + '-' +
      (pose === 'throw' || pose === 'lose' ? pose : 'idle') + '.png'
    const frame = pose === 'throw' ? 'throw' : 'idle'
    return '../sprites/trainers/jobs/' + job + '/v' + variant + '-' + frame + '.png'
  }
})()
