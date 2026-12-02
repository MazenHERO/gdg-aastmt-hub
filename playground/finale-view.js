import {celebrationResults} from './core.js';

export function finaleView(state,{projector,icon,mark,avatar,format,e,btn,iconBtn}){
  const result=celebrationResults(state),finale=state.session.finale;
  const shared=result.winners.length>1,hasWinner=result.winners.length>0;
  const heading=shared?'Sharing the spotlight':hasWinner?result.winners[0].name:'A round of applause for everyone';
  const confetti=Array.from({length:56},(_,i)=>`<i class="confetti-piece" style="--x:${(i*37+7)%100}%;--delay:${(i%9)*.11}s;--duration:${3.2+(i%5)*.23}s;--turn:${(i%2?1:-1)*(360+i*19)}deg;--confetti-color:${['#4285F4','#EA4335','#FBBC04','#34A853'][i%4]}"></i>`).join('');
  return `<main class="celebration" id="main" aria-labelledby="celebration-title">
    <div class="celebration-confetti" aria-hidden="true">${confetti}</div>
    <header class="celebration-header"><div class="celebration-brand">${mark()}<div><strong>GDG AASTMT Cairo</strong><small>SESSION ARENA</small></div></div><div class="celebration-session">${e(finale.sessionName)}<span>SESSION COMPLETE</span></div>${projector?iconBtn('Enter or exit fullscreen','fullscreen','fullscreen'):''}</header>
    <section class="celebration-stage">
      <div class="celebration-kicker"><span></span> A MOMENT TO CELEBRATE <span></span></div>
      <div class="celebration-trophy" aria-hidden="true">${icon(hasWinner?'trophy':'spark')}</div>
      <p class="celebration-label">${shared?'OUR JOINT CHAMPIONS':hasWinner?'OUR SESSION CHAMPION':'THANK YOU FOR BEING HERE'}</p>
      <h1 id="celebration-title" tabindex="-1">${e(heading)}</h1>
      ${shared?`<div class="celebration-champions ${result.winners.length>3?'many':''}">${result.winners.map(p=>`<div class="celebration-champion">${avatar(p)}<strong>${e(p.name)}</strong></div>`).join('')}</div>`:''}
      ${hasWinner?`<div class="celebration-score"><span>${format(result.topScore)}</span> XP <i aria-hidden="true">✦</i> ${shared?'A shared victory':'Beautifully earned'}</div>`:'<p class="celebration-no-score">Every question is a beginning. Every attempt is progress.</p>'}
      <div class="celebration-thanks"><h2>The whole room deserves applause</h2><p>For every question asked, every idea shared, and every bug we worked through: thank you.</p><strong>Your curiosity made this session better.</strong></div>
      <div class="celebration-stats"><span><strong>${format(result.participantCount)}</strong> participants</span><i aria-hidden="true"></i><span><strong>${format(result.totalXP)}</strong> XP earned together</span></div>
      ${!projector?`<div class="celebration-actions">${btn('Back to final leaderboard','close-celebration','celebration-secondary','back')}${btn('Start next session','finish','celebration-primary','arrow')}</div><p class="celebration-footnote">Take a moment. Celebrate each other. The next adventure can wait.</p>`:''}
    </section>
    <div class="celebration-colors" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
  </main>`;
}
