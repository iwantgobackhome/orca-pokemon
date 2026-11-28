// A classic panel script. The generator updates the lookup tables from the model sheets.
globalThis.trainerArtUrl = (() => {
  // BEGIN GENERATED ROSTER
  const jobs = new Map([
    ['야근하는 백엔드 개발자', 'backend'],
    ['테스트 장인', 'tester'],
    ['새내기 인턴', 'intern'],
    ['레거시 유지보수자', 'legacy'],
    ['픽셀 디자이너', 'pixel'],
    ['데브옵스 엔지니어', 'devops'],
    ['데이터 분석가', 'analyst'],
    ['보안 담당자', 'security'],
    ['프론트엔드 개발자', 'frontend'],
    ['키보드 조립가', 'keyboard'],
    ['버그 추적자', 'bug-tracker'],
    ['문서 작가', 'writer'],
    ['클라우드 설계자', 'cloud'],
    ['게임 기획자', 'game-planner'],
    ['데이터베이스 관리자', 'database'],
    ['접근성 연구원', 'accessibility'],
    ['로봇 정비사', 'roboticist'],
    ['열관리 엔지니어', 'thermal'],
    ['패킷 배달원', 'courier'],
    ['오픈소스 정원사', 'gardener'],
    ['백업 관리자', 'backup'],
    ['코드 리뷰어', 'reviewer'],
    ['로그 수집가', 'logger'],
    ['음향 프로그래머', 'audio'],
  ])
  const league = new Set([
    'gym-spout',
    'gym-port',
    'gym-cache',
    'gym-stream',
    'gym-flame',
    'gym-thread',
    'gym-clock',
    'gym-merge',
    'elite-stack',
    'elite-index',
    'elite-night',
    'elite-router',
    'champion-release',
  ])
  // END GENERATED ROSTER

  return function trainerArtUrl(opponent, pose = 'idle') {
    if (league.has(opponent?.id)) {
      const frame = pose === 'lose' || pose === 'throw' ? pose : 'idle'
      return '../sprites/trainers/league/' + opponent.id + '/' + frame + '.png'
    }
    const job = jobs.get(opponent?.className)
    if (!job) return ''
    // IDs contain the date and difficulty. A named coworker keeps their appearance on a rematch.
    const identity = opponent.name || opponent.id || job
    let hash = 2166136261
    for (const character of identity) {
      hash = Math.imul(hash ^ character.codePointAt(0), 16777619)
    }
    const variant = (hash >>> 0) % 3
    const frame = pose === 'throw' ? 'throw' : 'idle'
    return '../sprites/trainers/jobs/' + job + '/v' + variant + '-' + frame + '.png'
  }
})()
