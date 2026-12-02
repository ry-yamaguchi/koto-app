import React, { useState } from 'react'

export interface FieldDef { key: string; label: string; secret?: boolean; placeholder?: string }

export default function Field({ def, value, onChange }: { def: FieldDef; value: string; onChange: (v: string) => void }) {
  const [show, setShow] = useState(false)
  return (
    <div>
      <label className="text-[11px] font-medium text-ink-secondary">{def.label}</label>
      <div className="mt-1 flex items-center gap-1.5">
        <input
          type={def.secret && !show ? 'password' : 'text'}
          value={value}
          onChange={e => onChange(e.target.value)}
          placeholder={def.placeholder}
          className="flex-1 bg-surface border border-line rounded-lg px-3 py-2 text-sm text-ink placeholder-ink-muted outline-none focus:border-sakura transition-colors"
        />
        {def.secret && (
          <button onClick={() => setShow(s => !s)} className="text-xs text-ink-muted hover:text-ink w-8 h-8 rounded-lg hover:bg-overlay flex-none" title={show ? '隠す' : '表示'}>
            {show ? '🙈' : '👁'}
          </button>
        )}
      </div>
    </div>
  )
}
