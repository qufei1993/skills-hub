import { useState } from 'react'
import { Check, LoaderCircle } from 'lucide-react'
import type { TFunction } from 'i18next'

export type BulkResolution = 'keep_local' | 'use_remote'

type Props = {
  count: number
  disabled: boolean
  applying: boolean
  onApply: (choice: BulkResolution) => Promise<void>
  t: TFunction
}

export default function DeviceSyncBulkResolution({ count, disabled, applying, onApply, t }: Props) {
  const [choice, setChoice] = useState<BulkResolution | null>(null)
  return (
    <section className="device-sync-bulk-resolution" aria-label={t('deviceSync.bulkTitle')}>
      <div className="device-sync-bulk-toolbar">
        <strong>{t('deviceSync.bulkTitle')}</strong>
        <div className="device-sync-bulk-choices">
          {(['keep_local', 'use_remote'] as const).map(option => (
            <button key={option} type="button" className="btn btn-secondary"
              aria-pressed={choice === option} disabled={disabled}
              onClick={() => setChoice(option)}>
              {choice === option && <Check size={14} aria-hidden="true" />}
              {t(`deviceSync.bulkChoice.${option}`)}
            </button>
          ))}
        </div>
      </div>
      {choice && <div className="device-sync-bulk-confirm">
        <p>{t(`deviceSync.bulkEffect.${choice}`, { count })}</p>
        <button className="btn btn-primary" type="button" disabled={disabled}
          onClick={async () => { await onApply(choice); setChoice(null) }}>
          {applying && <LoaderCircle className="spin" size={14} aria-hidden="true" />}
          {t(applying ? 'deviceSync.bulkApplying' : 'deviceSync.bulkApply', { count })}
        </button>
      </div>}
    </section>
  )
}
