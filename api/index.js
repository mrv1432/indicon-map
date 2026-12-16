import { invalidateByTag } from '@vercel/functions'
import { createApp } from '../server/app.mjs'
import { blobStore } from '../server/store.mjs'

let store
const app = createApp(() => (store ??= blobStore()), {
  // Visitors get a copy cached for two minutes; drop it as soon as something is saved.
  onChange: () => invalidateByTag('content').catch((e) => console.warn('cache not cleared', e.message)),
})
export const GET = app, POST = app, PUT = app, PATCH = app, DELETE = app
