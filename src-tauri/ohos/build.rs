#[path = "../build.rs"]
mod shared;

fn main() {
    napi_build_ohos::setup();
    shared::main();
}
