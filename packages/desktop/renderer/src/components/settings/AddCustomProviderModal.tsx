export interface AddCustomProviderModalProps {
  open: boolean
  onClose: () => void
  onCreated?: (id: string) => void
}

export function AddCustomProviderModal({ open, onClose }: AddCustomProviderModalProps) {
  if (!open) return null
  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="add-custom-modal" onMouseDown={(e) => e.stopPropagation()}>
        {/* T8 fills body */}
      </div>
    </div>
  )
}
