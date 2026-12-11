// The root type program has no Vue plugin: a component a test mounts is typed here.
declare module '*.vue' {
  import type { DefineComponent } from 'vue'

  const component: DefineComponent
  export default component
}
