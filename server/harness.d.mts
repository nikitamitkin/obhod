export function createRuntime(opts: { dataPath: string; statePath?: string }): {
  post(body: string): string
  sheet(name: string): unknown[][]
}
