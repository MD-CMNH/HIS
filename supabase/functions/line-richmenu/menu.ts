// Rich menus. Images: app/public/line/richmenu.jpg (patients, 2500x1686, the
// default menu) and app/public/line/porter-menu.jpg (porters, 2500x843, set per
// user when a porter links LINE). A tap sends the same text a person could type,
// so line-webhook handles it unchanged; with a LIFF app set, "จองนัด" opens the
// booking calendar instead.
import { PATIENT_MENU_NAME, PORTER_MENU_NAME } from '../_shared/line.ts'

export const MENU_NAME = PATIENT_MENU_NAME

type Action = { type: 'message'; label: string; text: string } | { type: 'uri'; label: string; uri: string }
const area = (x: number, y: number, width: number, height: number, action: Action) => ({ bounds: { x, y, width, height }, action })
const say = (text: string): Action => ({ type: 'message', label: text, text })

export function patientMenu(liffId?: string | null) {
  return {
    size: { width: 2500, height: 1686 },
    selected: true,
    name: PATIENT_MENU_NAME,
    chatBarText: 'เมนู',
    areas: [
      area(0, 0, 833, 960, say('คิวของฉัน')),
      area(833, 0, 834, 960, say('เช็คอิน')),
      area(1667, 0, 833, 960, liffId ? { type: 'uri', label: 'จองนัด', uri: `https://liff.line.me/${liffId}` } : say('จองนัด')),
      area(0, 960, 625, 726, say('ยืนยันนัด')),
      area(625, 960, 625, 726, say('เลื่อนนัด')),
      area(1250, 960, 625, 726, say('ยกเลิกนัด')),
      area(1875, 960, 625, 726, say('ช่วยเหลือ')),
    ],
  }
}
// kept for callers that want the chat-only menu
export const RICH_MENU = patientMenu()

export function porterMenu(appUrl: string) {
  return {
    size: { width: 2500, height: 843 },
    selected: true,
    name: PORTER_MENU_NAME,
    chatBarText: 'งานเปล',
    areas: [
      area(0, 0, 1250, 843, say('งานเปล')),
      area(1250, 0, 625, 843, { type: 'uri', label: 'เปิดแอป', uri: appUrl }),
      area(1875, 0, 625, 843, say('ช่วยเหลือ')),
    ],
  }
}

// JPEG or PNG, at most 1 MB (LINE's limit)
export function imageType(bytes: Uint8Array): 'image/jpeg' | 'image/png' | null {
  if (bytes.length > 1024 * 1024 || bytes.length < 8) return null
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png'
  return null
}

// Replace a menu: create the new one, upload its image, (for the patient menu)
// make it the default, then delete older copies, so patients are never left
// without a menu. Users linked to a deleted copy fall back to the default, so
// the porter menu is only installed when it is missing (see index.ts).
export async function installMenu(token: string, image: Uint8Array, fetchFn: typeof fetch = fetch,
  def: { name: string } = RICH_MENU, asDefault = true): Promise<string> {
  const type = imageType(image)
  if (!type) throw new Error('รูปเมนูต้องเป็น JPEG/PNG ไม่เกิน 1 MB')
  const auth = { Authorization: `Bearer ${token}` }
  const ok = async (r: Response, what: string) => {
    if (!r.ok) throw new Error(`${what}: LINE ${r.status} ${(await r.text()).slice(0, 200)}`)
    return r
  }
  const list = await (await ok(await fetchFn('https://api.line.me/v2/bot/richmenu/list', { headers: auth }), 'list')).json() as
    { richmenus?: { richMenuId: string; name: string }[] }
  const { richMenuId } = await (await ok(await fetchFn('https://api.line.me/v2/bot/richmenu', {
    method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify(def),
  }), 'create')).json() as { richMenuId: string }
  await ok(await fetchFn(`https://api-data.line.me/v2/bot/richmenu/${richMenuId}/content`, {
    method: 'POST', headers: { ...auth, 'Content-Type': type }, body: image.slice().buffer as ArrayBuffer,
  }), 'image')
  if (asDefault) {
    await ok(await fetchFn(`https://api.line.me/v2/bot/user/all/richmenu/${richMenuId}`, { method: 'POST', headers: auth }), 'default')
  }
  for (const m of list.richmenus ?? []) {
    if (m.name === def.name && m.richMenuId !== richMenuId) {
      await fetchFn(`https://api.line.me/v2/bot/richmenu/${m.richMenuId}`, { method: 'DELETE', headers: auth })
    }
  }
  return richMenuId
}
