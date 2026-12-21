// 시안은 앱 페이지와 다른 주소에서 내준다. 앱 페이지의 정책을 물려받지 않고 아래 정책만 적용된다.
export const scheme = 'codemoru-preview'
export const frameUrl = (kind: 'mock' | 'capture', id: string) => scheme + '://' + kind + '/' + id
export function parsePreviewUrl(url: string) {
  const match = new RegExp('^' + scheme + '://(mock|capture)/([A-Za-z0-9-]{1,64})$').exec(url)
  return match ? { kind: match[1] as 'mock' | 'capture', id: match[2] } : null
}
// 스크립트와 스타일은 문서 안에 적은 것만 실행한다. 외부 요청, 폼 전송, 새 창, 상위 창 이동, 같은 출처 권한은 없다.
const policy = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data:',
  "base-uri 'none'",
  "form-action 'none'",
  'sandbox allow-scripts'
].join('; ')
export function mockResponse(html: string) {
  return {
    body: html,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': policy,
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-store'
    }
  }
}
// 앱 창이 불러올 수 있는 것은 앱 자신의 화면 파일과 미리 보기 주소뿐이다.
export function allowRequest(url: string, appRoot: string) {
  if (parsePreviewUrl(url)) return true
  if (!URL.canParse(url)) return false
  const target = new URL(url)
  if (target.protocol !== 'file:' || target.host) return false
  const path = decodeURIComponent(target.pathname)
  return path.startsWith(appRoot.replace(/\/+$/, '') + '/') && !path.split('/').includes('..')
}
