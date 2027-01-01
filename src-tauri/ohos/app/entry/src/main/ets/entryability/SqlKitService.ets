import { util } from '@kit.ArkTS'
import { common } from '@kit.AbilityKit'
import { deviceInfo, BusinessError } from '@kit.BasicServicesKit'
import { fileIo as fs, picker } from '@kit.CoreFileKit'
import { iap } from '@kit.IAPKit'
import { hilog } from '@kit.PerformanceAnalysisKit'
import { DEBUG, IAP_SANDBOX } from 'BuildProfile'
import { allowStoreAction, queryStoreOffers, storeFailure } from './IapEnvironment'
import { sessionAsset } from './SessionAsset'

interface Operation {
  action: string
  value?: string
  owner?: string
  id?: string
  ids?: string[]
  checkout?: boolean
  payload?: string
  current?: boolean
  cursor?: string
}

interface Offer {
  id: string
  currency: string
  microPrice: number
  price: string
  period: string
}

const vault = IAP_SANDBOX ? 'sqlkit.sandbox.mobile.session.v1' : 'sqlkit.mobile.session.v1'
const subscription = iap.ProductType.AUTORENEWABLE

export function handheld(): boolean {
  return deviceInfo.deviceType === 'phone' || deviceInfo.deviceType === 'tablet'
}

async function archive(context: common.UIAbilityContext, data?: string): Promise<string> {
  try {
    const dialog = new picker.DocumentViewPicker(context)
    if (data !== undefined) {
      const options = new picker.DocumentSaveOptions()
      options.newFileNames = ['SqlKit-' + Date.now() + '.sqlkit-backup']
      const paths = await dialog.save(options)
      if (!paths.length) return '{}'
      const file = await fs.open(paths[0], fs.OpenMode.WRITE_ONLY | fs.OpenMode.CREATE | fs.OpenMode.TRUNC)
      try {
        const bytes = new util.TextEncoder().encodeInto(data)
        if (await fs.write(file.fd, bytes.buffer) !== bytes.byteLength) throw new Error('Incomplete archive')
      } finally {
        await fs.close(file)
      }
      return '{}'
    }
    const options = new picker.DocumentSelectOptions()
    options.maxSelectNumber = 1
    const paths = await dialog.select(options)
    if (!paths.length) return '{}'
    const file = await fs.open(paths[0], fs.OpenMode.READ_ONLY)
    try {
      const size = (await fs.stat(file.fd)).size
      if (!size || size > 128 * 1024 * 1024) throw new Error('Invalid archive size')
      const buffer = new ArrayBuffer(size)
      if (await fs.read(file.fd, buffer) !== size) throw new Error('Incomplete archive')
      return JSON.stringify({ value: util.TextDecoder.create('utf-8').decodeToString(new Uint8Array(buffer)) })
    } finally {
      await fs.close(file)
    }
  } catch {
    return JSON.stringify({ error: 'storage' })
  }
}

async function store(context: common.UIAbilityContext, op: Operation): Promise<string> {
  let stage = op.action
  try {
    if (!await allowStoreAction(op.action, DEBUG, IAP_SANDBOX, () => iap.isSandboxActivated(context))) {
      if (op.action === 'buy') return JSON.stringify({ rejected: true })
      return JSON.stringify({ error: 'unavailable' })
    }
    if (op.action === 'manage') {
      await iap.showManagedSubscriptions(context, { windowScreenMode: iap.WindowScreenMode.FULLSCREEN })
      return '{}'
    }
    if (op.action === 'buy' && op.id && op.payload) {
      try {
        const result = await iap.createPurchase(context, {
          productId: op.id,
          productType: subscription,
          developerPayload: op.payload
        })
        return JSON.stringify({ record: result.purchaseData })
      } catch (e) {
        const code = (e as BusinessError).code
        if (code === iap.IAPErrorCode.USER_CANCELED) return JSON.stringify({ cancelled: true })
        const rejected: number[] = [
          iap.IAPErrorCode.ACCOUNT_NOT_LOGGED_IN, iap.IAPErrorCode.PRODUCT_OWNED,
          iap.IAPErrorCode.ACCOUNT_TERRITORY_NOT_SUPPORTED, iap.IAPErrorCode.PRODUCT_TERRITORY_NOT_SUPPORTED,
          iap.IAPErrorCode.INVALID_PRODUCT, iap.IAPErrorCode.APP_NOT_AUTHORIZED, iap.IAPErrorCode.USER_NOT_ALLOWED,
          iap.IAPErrorCode.APP_NOT_DEBUG, iap.IAPErrorCode.ACCOUNT_NOT_TEST
        ]
        if (rejected.includes(code)) return JSON.stringify({ rejected: true })
        throw new Error('Unknown purchase outcome')
      }
    }
    if (op.action === 'purchases') {
      const param: iap.QueryPurchasesParameter = {
        productType: subscription,
        queryType: op.current ? iap.PurchaseQueryType.CURRENT_ENTITLEMENT : iap.PurchaseQueryType.UNFINISHED
      }
      if (op.cursor) param.continuationToken = op.cursor
      const result = await iap.queryPurchases(context, param)
      return JSON.stringify({ records: result.purchaseDataList ?? [], cursor: result.continuationToken })
    }
    if (op.action === 'products' && op.ids) {
      const ids = op.ids
      const products = await queryStoreOffers<iap.Product[]>(op.checkout === true, () => {
        stage = 'environment'
        return iap.queryEnvironmentStatus(context)
      }, () => {
        stage = 'products'
        return iap.queryProducts(context, { productType: subscription, productIds: ids })
      })
      const offers: Offer[] = []
      for (const product of products) {
        const info = product.subscriptionInfo
        if (!info || product.type !== subscription || info.periodCount !== 1 ||
          (product.status !== undefined && product.status !== iap.ProductStatus.VALID)) continue
        const period = info.periodUnit === iap.PeriodUnit.MONTH ? 'month' :
          (info.periodUnit === iap.PeriodUnit.YEAR ? 'year' : '')
        if (!period || !product.localPrice || info.introductoryOffer !== undefined) continue
        offers.push({
          id: product.id, currency: product.currency, period: period, microPrice: product.microPrice,
          price: product.localPrice
        })
      }
      return JSON.stringify({ products: offers })
    }
    throw new Error('Unsupported operation')
  } catch (error) {
    const code = (error as BusinessError)?.code ?? 0
    hilog.warn(0, 'SqlKitIAP', '%{public}s failed (%{public}d)', stage, code)
    return JSON.stringify({ error: storeFailure(code) })
  }
}

export async function service(context: common.UIAbilityContext, request: string): Promise<string> {
  const op = JSON.parse(request) as Operation
  if (op.action === 'import' || op.action === 'export') return archive(context, op.value)
  if (op.action === 'workspaceKey' && op.owner) {
    const name = 'sqlkit.workspace.v1.' + op.owner
    if (op.value === '') return JSON.stringify({ value: await sessionAsset('clear', name) })
    let key = await sessionAsset('read', name)
    if (!key && op.value) {
      await sessionAsset(op.value, name)
      key = await sessionAsset('read', name)
    }
    return JSON.stringify({ value: key })
  }
  if (['products', 'buy', 'purchases', 'manage'].includes(op.action) &&
    (handheld() || deviceInfo.deviceType === '2in1' || deviceInfo.deviceType === 'pc')) {
    return store(context, op)
  }
  if (!handheld()) throw new Error('Unsupported operation')
  if (op.action === 'readSession') return JSON.stringify({ value: await sessionAsset('read', vault) })
  if (op.action === 'writeSession' && op.value) {
    await sessionAsset(op.value, vault)
    return '{}'
  }
  if (op.action === 'device') {
    return JSON.stringify({ model: deviceInfo.productModel, brand: deviceInfo.brand, odid: deviceInfo.ODID })
  }
  throw new Error('Unsupported operation')
}
