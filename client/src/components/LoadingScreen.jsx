/**
 * Экран загрузки: три огня фирменных оттенков пар (индиго, бирюза,
 * янтарь) крутятся по общей орбите. Радиус орбиты «дышит» с периодом
 * оборота: огни сходятся к центру, смешиваются и снова расходятся.
 * Стили — .loader-ring в css/motion.css (там же reduced-motion).
 */
export default function LoadingScreen({ label = 'Загрузка' }) {
  return (
    <div className="loader-screen" role="status" aria-label={label}>
      <div className="loader" aria-hidden="true">
        <div className="loader-ring">
          <span className="loader-dot loader-dot-indigo" />
          <span className="loader-dot loader-dot-teal" />
          <span className="loader-dot loader-dot-amber" />
        </div>
      </div>
    </div>
  )
}
