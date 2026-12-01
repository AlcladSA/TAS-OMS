import { storeLabel } from '@/lib/inventory'
import { today } from '@/lib/tas'
import { Combobox, Modal } from '../../ui'
import LinesForm from '../../inventory/LinesForm'
import { postFgAdjustment } from '../actions'

// Modal for signed FG stock adjustments using postFgAdjustment (material = FG item id, qty = pieces).
export default function FgMoveModal({ fgStores = [], fgMaterials = [] }) {
  return (
    <Modal
      title="FG Stock Adjustment"
      icon="ph-sliders-horizontal"
      label="Adjust stock"
      btnIcon="ph-sliders-horizontal"
      btnClass="btn btn-primary btn-sm"
      size="large"
    >
      <div className="modal-body">
        <LinesForm
          action={postFgAdjustment}
          materials={fgMaterials}
          signed
          whole
          title="FG items (pieces)"
          submit={{ label: 'Post FG adjustment', icon: 'ph-check', cls: 'btn btn-primary' }}
        >
          <div className="fgrid-2 mb-12">
            <div className="fg">
              <label htmlFor="adjust-fg-store">FG store <span className="req">*</span></label>
              <Combobox
                id="adjust-fg-store"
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
              <label htmlFor="adjust-fg-date">Date</label>
              <input id="adjust-fg-date" name="date" type="date" defaultValue={today()} max={today()} required />
            </div>
            <div className="fg full">
              <label htmlFor="adjust-fg-reason">Reason <span className="req">*</span></label>
              <input id="adjust-fg-reason" name="reason" required placeholder="Stock count difference, damaged in store…" />
            </div>
          </div>
        </LinesForm>
      </div>
    </Modal>
  )
}
