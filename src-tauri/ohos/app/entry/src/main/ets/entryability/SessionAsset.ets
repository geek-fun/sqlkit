import { asset } from '@kit.AssetStoreKit'
import { BusinessError } from '@kit.BasicServicesKit'
import { util } from '@kit.ArkTS'
import { IAP_SANDBOX } from 'BuildProfile'

const pcSession = IAP_SANDBOX ? 'sqlkit.sandbox.pc.session.v1' : 'sqlkit.pc.session.v1'

// A bridge timeout does not cancel an Asset Store write. Keep later clears behind it.
let pending: Promise<void> = Promise.resolve()
export function sessionAsset(operation: string, name: string = pcSession): Promise<string> {
  const task = pending.then(() => accessAsset(operation, name))
  pending = task.then(() => {}, () => {})
  return task
}

// Keep credentials and wrapping keys in distinct device-unlocked assets.
async function accessAsset(operation: string, name: string): Promise<string> {
  const attributes: asset.AssetMap = new Map()
  attributes.set(asset.Tag.ALIAS, new util.TextEncoder().encodeInto(name))
  try {
    if (operation === 'read') {
      attributes.set(asset.Tag.RETURN_TYPE, asset.ReturnType.ALL)
      const records = await asset.query(attributes)
      const value = records[0]?.get(asset.Tag.SECRET)
      if (value instanceof Uint8Array) {
        return util.TextDecoder.create('utf-8').decodeToString(value)
      }
      return ''
    }
    if (operation === 'clear') {
      await asset.remove(attributes)
    } else {
      attributes.set(asset.Tag.ACCESSIBILITY, asset.Accessibility.DEVICE_UNLOCKED)
      attributes.set(asset.Tag.CONFLICT_RESOLUTION, asset.ConflictResolution.OVERWRITE)
      attributes.set(asset.Tag.SECRET, new util.TextEncoder().encodeInto(operation))
      await asset.add(attributes)
    }
    return ''
  } catch (error) {
    if ((operation === 'read' || operation === 'clear') &&
        (error as BusinessError).code === asset.ErrorCode.NOT_FOUND) {
      return ''
    }
    throw new Error('Session storage unavailable')
  }
}
