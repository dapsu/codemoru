import type { Provider } from '../../shared/contracts'
export interface Vault {
  read(provider: Provider): Promise<string | null>
  write(provider: Provider, key: string): Promise<void>
  remove(provider: Provider): Promise<void>
}
async function entry(provider: Provider) {
  if (process.platform !== 'darwin') throw new Error('keychain')
  const { AsyncEntry } = await import('@napi-rs/keyring')
  return new AsyncEntry('CodeMoru API', provider)
}
export const keychain: Vault = {
  async read(p) {
    return (await entry(p)).getPassword()
  },
  async write(p, k) {
    await (await entry(p)).setPassword(k)
  },
  async remove(p) {
    await (await entry(p)).deleteCredential()
  }
}
