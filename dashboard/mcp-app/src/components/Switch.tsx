/** 轻量化开关控件（复刻 Memloom Switch 交互手感与无障碍语义）。 */
export function Switch(props: {
  checked: boolean
  disabled?: boolean
  label?: string
  testId?: string
  onChange: () => void
}) {
  return (
    <div
      class="switch-wrap"
      onClick={(ev) => {
        ev.stopPropagation()
        if (!props.disabled) props.onChange()
      }}
    >
      {props.label ? <span class="mono">{props.label}</span> : null}
      <button
        type="button"
        role="switch"
        aria-checked={props.checked}
        data-testid={props.testId}
        disabled={props.disabled}
        class={`switch-btn ${props.checked ? 'on' : ''}`}
      >
        <span class="switch-knob" />
      </button>
    </div>
  )
}
