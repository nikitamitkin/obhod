import path from 'node:path'
import type { Plugin } from 'vite'
import { createRuntime } from './harness.mjs'

/** Только для `npm run dev`: тот же server/Code.gs отвечает на /obhod/api из локальной копии таблицы. */
export function devApi(): Plugin {
  return {
    name: 'obhod-dev-api',
    apply: 'serve',
    configureServer(server) {
      const dataPath = process.env.OBHOD_DATA || path.resolve(import.meta.dirname, '../../../data/cleaned/261210 Живой обход/261210_обход_таблица.json')
      const statePath = path.resolve(import.meta.dirname, '.dev-state.json')
      const rt = createRuntime({ dataPath, statePath })
      server.middlewares.use('/obhod/api', (req, res) => {
        let body = ''
        req.on('data', (c) => (body += c))
        req.on('end', () => {
          const out = req.method === 'POST' ? rt.post(body) : JSON.stringify({ ok: true, service: 'obhod-dev' })
          setTimeout(() => {
            res.setHeader('Content-Type', 'application/json; charset=utf-8')
            res.end(out)
          }, 300)
        })
      })
    },
  }
}
