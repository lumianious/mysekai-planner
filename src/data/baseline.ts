// Master data and catalogue metadata are read from one pinned commit.
export const MASTER_REVISION = '100ea878981049c0666a165abd4400df36c5d664'
const REMOTE_DATA_BASE_URL = 'https://raw.githubusercontent.com/Sekai-World/sekai-master-db-diff/' + MASTER_REVISION
const LOCAL_DATA_BASE_URL = `${import.meta.env.BASE_URL}__local-master`

// The local launcher serves hash-verified master files from its ignored cache.
// Production builds and the ordinary Vite dev server keep the pinned upstream URL.
export const DATA_BASE_URL = import.meta.env.DEV && import.meta.env.MODE === 'planner'
  ? LOCAL_DATA_BASE_URL
  : REMOTE_DATA_BASE_URL
