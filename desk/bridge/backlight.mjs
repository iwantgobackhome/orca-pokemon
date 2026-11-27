import { setTimeout as delay } from 'node:timers/promises'

export async function sweepBacklight(link,{hz,signal,log=console.log,hold=delay}={}){
  try{
    for(const duty of [255,224,192,160,128,112,96,80,64,48,32]){
      signal?.throwIfAborted()
      const reading=await link.backlight({duty,hz})
      if(!reading.active || reading.pwm!==duty)throw Error('PWM 읽기 불일치 · '+JSON.stringify(reading))
      log('PWM '+reading.pwm+' / 255   ·   '+reading.hz+' Hz   ·   4초')
      await hold(4000,undefined,{signal})
    }
  }finally{
    if(link.ready){
      const restored=await link.backlight({restore:true})
      if(restored.active)throw Error('백라이트 복원 실패')
      log('기본 조명 복원 · PWM '+restored.pwm+' / 255   ·   '+restored.hz+' Hz')
    }
  }
}
