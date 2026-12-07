import { generateRows, type PersonRow } from '@swcstudio/core'
import { useVirtualizer } from '@tanstack/react-virtual'
import { useRef, useState } from 'react'

const ROW_HEIGHT = 32

export default function VirtualList() {
  const [rows] = useState<Array<PersonRow>>(() => generateRows(500))
  const parentRef = useRef<HTMLDivElement>(null)

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 5,
  })

  return (
    <div ref={parentRef} className="virtual-scroll" style={{ height: 320 }}>
      <div
        style={{
          height: virtualizer.getTotalSize(),
          position: 'relative',
          width: '100%',
        }}
      >
        {virtualizer.getVirtualItems().map((item) => {
          const row = rows[item.index]
          if (!row) return null
          return (
            <div
              key={item.key}
              className="virtual-row"
              style={{
                height: item.size,
                transform: `translateY(${item.start}px)`,
              }}
            >
              #{row.id} {row.name} — {row.role}
            </div>
          )
        })}
      </div>
    </div>
  )
}
