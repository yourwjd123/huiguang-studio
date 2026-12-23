export const suffix = (blob) => blob.type.split('/')[1].replace('jpeg', 'jpg')

export function fromBase64(data) {
  const raw = atob(data)
  const bytes = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  const type = raw.startsWith('\x89PNG')
    ? 'png'
    : raw.startsWith('\xff\xd8\xff')
      ? 'jpeg'
      : raw.slice(8, 12) === 'WEBP'
        ? 'webp'
        : ''
  if (!type) throw new Error('返回的文件不是有效的 PNG、JPEG 或 WebP 图片。')
  return new Blob([bytes], { type: 'image/' + type })
}

function asDataURL(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

function png(canvas) {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('无法导出图片，请降低分辨率。'))),
      'image/png'
    )
  )
}
function surface([w, h]) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  return canvas
}

export async function decodeFile(blob) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(blob.type))
    throw new Error('请选择 PNG、JPEG 或 WebP 图片。')
  if (blob.size > 15 * 1024 * 1024) throw new Error('上传图片请控制在 15 MiB 以内。')
  const bitmap = await createImageBitmap(blob).catch(() => null)
  if (!bitmap) throw new Error('无法解码该图片，请换用其他文件。')
  const { width, height } = bitmap
  bitmap.close()
  if (width * height > 32000000 || Math.max(width, height) > 8192)
    throw new Error('原图分辨率过高，请缩小后再试。')
  return [width, height]
}

export async function sourceBlob(art) {
  if (art.blob) return art.blob
  const file = await fetch(art.url)
  if (!file.ok) throw new Error('无法读取示例图片。')
  const img = await createImageBitmap(await file.blob())
  // Match the preview crop so the mask stays aligned on sample images.
  const canvas = surface(art.dims)
  const scale = Math.max(canvas.width / img.width, canvas.height / img.height)
  const width = img.width * scale,
    height = img.height * scale
  canvas
    .getContext('2d')
    .drawImage(
      img,
      (canvas.width - width) / 2,
      (canvas.height - height) * (art.id === 's0' ? 0.37 : 0.5),
      width,
      height
    )
  img.close()
  return png(canvas)
}

export async function imageData(art, normalize = false) {
  const blob = await sourceBlob(art)
  if (!normalize || blob.type === 'image/png') return asDataURL(blob)
  const bitmap = await createImageBitmap(blob)
  const canvas = surface(art.dims)
  canvas.getContext('2d').drawImage(bitmap, 0, 0)
  bitmap.close()
  return asDataURL(await png(canvas))
}

export async function maskData(ink, dims) {
  if (!ink.children.length) return undefined
  const canvas = surface(dims)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, ...dims)
  ctx.scale(dims[0] / 1000, dims[0] / 1000)
  ctx.globalCompositeOperation = 'destination-out'
  ctx.lineCap = ctx.lineJoin = 'round'
  for (const path of ink.children) {
    ctx.lineWidth = Number(path.getAttribute('stroke-width'))
    ctx.stroke(new Path2D(path.getAttribute('d')))
  }
  const file = await png(canvas)
  if (file.size > 4 * 1024 * 1024) throw new Error('蒙版超过 4 MiB，请减少笔画或缩小原图。')
  return asDataURL(file)
}

export function download(blob, name) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = name.replace(/[\\/:*?"<>|]/g, '_')
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(link.href), 60000)
}
