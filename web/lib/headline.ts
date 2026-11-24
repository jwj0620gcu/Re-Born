/**
 * 첫 화면 제목(인사말 + 문구). 접속 시각과 무작위 선택에 따라 달라져서 서버에서는 미리 그릴 수 없다.
 * 화면이 뜨자마자 보이도록, layout의 인라인 스크립트(HEADLINE_SCRIPT)가 React보다 먼저 제목을 채우고
 * 고른 값을 window.__coiHeadline에 남긴다. UploadStep은 그 값을 그대로 이어받는다.
 */
export interface Headline {
  greeting: string;
  lead: string;
  accent: string;
}

/** [시작 시각, 인사말] — 시각 오름차순. 첫 항목 이전(새벽)은 마지막 항목(밤)을 쓴다 */
const GREETINGS: [number, string][] = [
  [5, "좋은 아침이에요!"],
  [11, "안녕하세요!"],
  [17, "좋은 저녁이에요!"],
  [21, "늦은 밤이네요!"],
];

/** 인사말 뒤에 붙는 문구: [첫 줄, 강조되는 둘째 줄]. 들어올 때마다 하나를 고른다 */
const PHRASES: [string, string][] = [
  ["COI 조사를 시작할", "사건 자료를 보내주세요"],
  ["COI 조사에 필요한", "정보를 알려주세요"],
  ["COI 조사에 필요한 정보를 알려주시면", "다 찾아드릴게요"],
];

export const HEADLINE_LEAD_ID = "coi-headline-lead";
export const HEADLINE_ACCENT_ID = "coi-headline-accent";

export function pickHeadline(hour: number = new Date().getHours()): Headline {
  let greeting = GREETINGS[GREETINGS.length - 1][1];
  for (const [start, text] of GREETINGS) if (hour >= start) greeting = text;
  const [lead, accent] = PHRASES[Math.floor(Math.random() * PHRASES.length)];
  return { greeting, lead, accent };
}

/** pickHeadline과 같은 규칙을 브라우저에서 React보다 먼저 실행하는 스크립트 */
export const HEADLINE_SCRIPT = `(function(){try{var G=${JSON.stringify(GREETINGS)},P=${JSON.stringify(PHRASES)},h=new Date().getHours(),g=G[G.length-1][1];for(var i=0;i<G.length;i++){if(h>=G[i][0])g=G[i][1];}var p=P[Math.floor(Math.random()*P.length)];window.__coiHeadline={greeting:g,lead:p[0],accent:p[1]};var a=document.getElementById(${JSON.stringify(HEADLINE_LEAD_ID)}),b=document.getElementById(${JSON.stringify(HEADLINE_ACCENT_ID)});if(a&&b){a.textContent=g+" "+p[0];b.textContent=p[1];}}catch(e){}})();`;
