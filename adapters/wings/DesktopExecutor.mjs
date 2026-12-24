import { createDesktopExecutor } from '../dsh/host.mjs'

export default createDesktopExecutor(new URL('./settings.json', import.meta.url))
