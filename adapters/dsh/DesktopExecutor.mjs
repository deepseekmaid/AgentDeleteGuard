import { createDesktopExecutor } from './host.mjs'

export default createDesktopExecutor(new URL('./settings.json', import.meta.url))
