import { DefaultXComponent } from '@ohos-rs/ability'

interface PageBridge {
  notifyForeground(): void
  handleMobileBack(): boolean
}

@Entry
@Component
struct Index {
  private moduleName: string = AppStorage.get<string>('moduleName') ?? ''

  private bridge?: PageBridge

  async aboutToAppear(): Promise<void> {
    const libraryName = `lib${this.moduleName}.so`
    const library: ESObject = await import(libraryName)
    this.bridge = (library.default ?? library) as PageBridge
  }

  onPageShow(): void {
    this.bridge?.notifyForeground()
  }


  onBackPress(): boolean {
    return this.bridge?.handleMobileBack() ?? false
  }

  build() {
    Column() {
      DefaultXComponent({ moduleName: this.moduleName })
    }
    .width('100%')
    .height('100%')
  }
}
