// Rich menu for patients: the image is app/public/line/richmenu.jpg (2500x1686).
// Each tap sends the same text a patient could type, so line-webhook handles it unchanged.

export const MENU_NAME = 'his-patient-menu'

const area = (x: number, y: number, width: number, height: number, text: string) =>
  ({ bounds: { x, y, width, height }, action: { type: 'message', label: text, text } })

export const RICH_MENU = {
  size: { width: 2500, height: 1686 },
  selected: true,
  name: MENU_NAME,
  chatBarText: 'เมนู',
  areas: [
    area(0, 0, 833, 960, 'คิวของฉัน'),
    area(833, 0, 834, 960, 'เช็คอิน'),
    area(1667, 0, 833, 960, 'จองนัด'),
    area(0, 960, 625, 726, 'ยืนยันนัด'),
    area(625, 960, 625, 726, 'เลื่อนนัด'),
    area(1250, 960, 625, 726, 'ยกเลิกนัด'),
    area(1875, 960, 625, 726, 'ช่วยเหลือ'),
  ],
}

// JPEG or PNG, at most 1 MB (LINE's limit)
export function imageType(bytes: Uint8Array): 'image/jpeg' | 'image/png' | null {
  if (bytes.length > 1024 * 1024 || bytes.length < 8) return null
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png'
  return null
}

// Replace the patient menu: create the new one, upload its image, make it the default,
// then delete older copies, so patients are never left without a menu.
export async function installMenu(token: string, image: Uint8Array, fetchFn: typeof fetch = fetch): Promise<string> {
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
    method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify(RICH_MENU),
  }), 'create')).json() as { richMenuId: string }
  await ok(await fetchFn(`https://api-data.line.me/v2/bot/richmenu/${richMenuId}/content`, {
    method: 'POST', headers: { ...auth, 'Content-Type': type }, body: image.slice().buffer as ArrayBuffer,
  }), 'image')
  await ok(await fetchFn(`https://api.line.me/v2/bot/user/all/richmenu/${richMenuId}`, { method: 'POST', headers: auth }), 'default')
  for (const m of list.richmenus ?? []) {
    if (m.name === MENU_NAME && m.richMenuId !== richMenuId) {
      await fetchFn(`https://api.line.me/v2/bot/richmenu/${m.richMenuId}`, { method: 'DELETE', headers: auth })
    }
  }
  return richMenuId
}
