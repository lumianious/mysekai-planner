import { describe, expect, it } from 'vitest'
import { spatialErrorMessage } from '../sceneErrors'

describe('spatial validation guidance', () => {
  it('uses stable validation codes for stacking and unsupported ground placement', () => {
    expect(spatialErrorMessage({
      code: 'not-a-put-target',
      message: 'opaque validator detail',
    })).toContain('不能叠放')

    expect(spatialErrorMessage({
      code: 'unsupported',
      message: 'opaque validator detail',
    })).toContain('不能直接放在户外地面')
  })
})
