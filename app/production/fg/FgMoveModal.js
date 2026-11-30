import { storeLabel } from '@/lib/inventory'
import { today } from '@/lib/tas'
import { Combobox, Modal } from '../../ui'
import LinesForm from '../../inventory/LinesForm'
import { postFgAdjustment } from '../actions'

const KIND_CFG = {
  in: {
    title: 'Add FG Inward',
    icon: 'ph-sign-in',
    label: 'Add inward',
    btnIcon: 'ph-plus',
    btnClass: 'btn btn-ghost btn-sm',
    submitLabel: 'Post inward',
    placeholder: 'Production return, rework accepted, transfer in…',
    signed: false,
  },
  out: {
    title: 'Add FG Outward',
    icon: 'ph-sign-out',
    label: 'Add outward',
    btnIcon: 'ph-plus',
    btnClass: 'btn btn-ghost btn-sm',
    submitLabel: 'Post outward',
    placeholder: 'Sample dispatch, internal transfer, damaged in store…',
    signed: false,
  },
  adjust: {
    title: 'FG Stock Adjustment',
    icon: 'ph-sliders-horizontal',
    label: 'Adjust stock',
    btnIcon: 'ph-sliders-horizontal',
    btnClass: 'btn btn-primary btn-sm',
    submitLabel: 'Post FG adjustment',
    placeholder: 'Stock count difference, damaged in store…',
    signed: true,
  },
}

// Shared modal for manual FG Inward (+), Outward (-), and signed Stock Adjustment using postFgAdjustment.
export default function FgMoveModal({ kind = 'adjust', fgStores = [], fgMaterials = [], back = '/production/fg', btnClass }) {
  const cfg = KIND_CFG[kind] || KIND_CFG.adjust
  return (
    <Modal
      title={cfg.title}
      icon={cfg.icon}
      label={cfg.label}
      btnIcon={cfg.btnIcon}
      btnClass={btnClass || cfg.btnClass}
      size="large"
    >
      <div className="modal-body">
        <LinesForm
          action={postFgAdjustment}
          materials={fgMaterials}
          signed={cfg.signed}
          whole
          title="FG items (pieces)"
          submit={{ label: cfg.submitLabel, icon: 'ph-check', cls: 'btn btn-primary' }}
        >
          {(kind === 'in' || kind === 'out') && <input type="hidden" name="dir" value={kind} />}
          {back && <input type="hidden" name="back" value={back} />}
          <div className="fgrid-2 mb-12">
            <div className="fg">
              <label htmlFor={`${kind}-fg-store`}>FG store <span className="req">*</span></label>
              <Combobox
                id={`${kind}-fg-store`}
                name="store"
                defaultValue={fgStores.length === 1 ? String(fgStores[0].id) : ''}
                placeholder="Select FG store…"
                required
                requiredMsg="Choose an FG store."
                wide
                options={fgStores.map((s) => ({
                  value: String(s.id),
                  label: storeLabel(s),
                  badge: s.type,
                }))}
              />
            </div>
            <div className="fg">
              <label htmlFor={`${kind}-fg-date`}>Date</label>
              <input id={`${kind}-fg-date`} name="date" type="date" defaultValue={today()} max={today()} required />
            </div>
            <div className="fg full">
              <label htmlFor={`${kind}-fg-reason`}>Reason <span className="req">*</span></label>
              <input id={`${kind}-fg-reason`} name="reason" required placeholder={cfg.placeholder} />
            </div>
          </div>
        </LinesForm>
      </div>
    </Modal>
  )
}
