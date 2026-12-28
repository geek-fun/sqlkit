import { asset } from '@kit.AssetStoreKit'
import { BusinessError } from '@kit.BasicServicesKit'
import { util } from '@kit.ArkTS'

const alias = new util.TextEncoder().encodeInto('sqlkit.pc.session.v1')

// Only the device lease and account summary survive a restart.
export async function sessionAsset(operation: string): Promise<string> {
  const attributes: asset.AssetMap = new Map()
  attributes.set(asset.Tag.ALIAS, alias)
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
