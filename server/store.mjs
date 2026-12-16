// Two small JSON documents, "content" and "users". On Vercel they live in a private Blob store,
// on this computer in .data/, so local testing never touches the live data.
import fs from 'node:fs/promises'
import path from 'node:path'

export class Conflict extends Error {}

export function fileStore(dir) {
  const at = (name) => path.join(dir, `${name}.json`)
  return {
    async read(name) {
      try { const text = await fs.readFile(at(name), 'utf8'); return { data: JSON.parse(text), tag: text.length + ':' + text.slice(0, 80) } }
      catch (e) { if (e.code === 'ENOENT') return { data: null, tag: null }; throw e }
    },
    async write(name, data) {
      await fs.mkdir(dir, { recursive: true })
      await fs.writeFile(at(name), JSON.stringify(data, null, 1))
    },
  }
}

export async function blobStore(prefix = '') {
  const { get, put, BlobPreconditionFailedError } = await import('@vercel/blob')
  const at = (name) => `${prefix}${name}.json`
  return {
    async read(name) {
      // Larger files come compressed, with a weak tag (W/"…") that a later write would refuse. Ask for the plain file.
      const r = await get(at(name), { access: 'private', useCache: false, headers: { 'accept-encoding': 'identity' } })
      if (!r || r.statusCode !== 200) return { data: null, tag: null }
      return { data: await new Response(r.stream).json(), tag: r.blob.etag.replace(/^W\//, '') }
    },
    // Only overwrites the version that was read, so two people saving at once cannot lose each other's work.
    async write(name, data, tag) {
      try {
        await put(at(name), JSON.stringify(data), { access: 'private', contentType: 'application/json', addRandomSuffix: false, ...(tag ? { allowOverwrite: true, ifMatch: tag } : { allowOverwrite: false }) })
      } catch (e) {
        if (e instanceof BlobPreconditionFailedError || (!tag && /already exists/i.test(e.message))) throw new Conflict()
        throw e
      }
    },
  }
}
