/* eslint-disable react-refresh/only-export-components */
import { useEffect, useState } from 'react'
import {
  createConfirm, GlassDialog, GlassDialogClose, GlassDialogContent, GlassDialogFooter, GlassDialogTitle,
} from '@/components/liquid-glass/glass-dialog'

/**
 * Подтверждение из кода на GlassDialog вместо window.confirm:
 *   if (!(await askConfirm('Удалить конспект?', 'Удалить'))) return
 * Хост монтируется один раз в App (ConfirmHost), контроллер общий.
 */
const ask = createConfirm()
let setQuestion = null

export function askConfirm(title, confirmLabel = 'Удалить') {
  setQuestion?.({ title, confirmLabel })
  return ask()
}

export function ConfirmHost() {
  const [question, setQuestionState] = useState({ title: '', confirmLabel: 'Удалить' })
  useEffect(() => {
    setQuestion = setQuestionState
    return () => { setQuestion = null }
  }, [])
  return (
    <GlassDialog alert controller={ask.controller}>
      <GlassDialogContent>
        <GlassDialogTitle>{question.title}</GlassDialogTitle>
        <GlassDialogFooter>
          <GlassDialogClose>Отмена</GlassDialogClose>
          <GlassDialogClose variant="solid" value="confirm">{question.confirmLabel}</GlassDialogClose>
        </GlassDialogFooter>
      </GlassDialogContent>
    </GlassDialog>
  )
}
