const widthInput = document.querySelector('#mm')
const density = document.querySelector('#density')
const link = document.querySelector('#convert')
const presets = document.querySelectorAll('[data-size]')
const english = document.documentElement.lang === 'en'

function calculate() {
  const width = widthInput.valueAsNumber
  const valid = widthInput.validity.valid
  for (const button of presets) button.setAttribute('aria-pressed', String(width === Number(button.dataset.size)))
  document.querySelector('#pixels').textContent = valid
    ? Math.round(width * Number(density.value) / 25.4) + ' px'
    : '0.1 – 2000 mm'
  if (!valid) {
    link.removeAttribute('href')
    link.setAttribute('aria-disabled', 'true')
    return
  }
  link.removeAttribute('aria-disabled')
  const params = new URLSearchParams({format:'tiff', dpi:density.value, width:String(width)})
  if (english) params.set('lang','en')
  link.href = '../app/#' + params
}

for (const button of presets) button.onclick = () => {
  widthInput.value = button.dataset.size
  calculate()
}
widthInput.oninput = density.onchange = calculate
window.addEventListener('pageshow', calculate)
calculate()
