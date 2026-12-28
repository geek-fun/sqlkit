import { DefaultXComponent } from '@ohos-rs/ability'

@Entry
@Component
struct Index {
  private moduleName: string = AppStorage.get<string>('moduleName') ?? ''

  build() {
    Column() {
      DefaultXComponent({ moduleName: this.moduleName })
    }
    .width('100%')
    .height('100%')
  }
}
