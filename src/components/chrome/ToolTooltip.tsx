import * as Tooltip from '@radix-ui/react-tooltip'
import type { ReactElement } from 'react'

interface ToolTooltipProps {
  label: string
  shortcut?: string
  children: ReactElement
}

export function ToolTooltip({ label, shortcut, children }: ToolTooltipProps) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content className="workspace-tool-tooltip" sideOffset={8}>
          {shortcut ? `${label}（${shortcut}）` : label}
          <Tooltip.Arrow className="fill-white" />
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
}
