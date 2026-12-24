import { drawBox, isCurrentBinInstalledGlobally } from '@prisma/internals'
import type { Check } from 'checkpoint-client'
import { blue, bold } from 'kleur/colors'

const isPrismaInstalledGlobally = isCurrentBinInstalledGlobally()

export function printUpdateMessage(checkResult: Check.Result | 0 | void): void {
  const shouldHide = process.env.PRISMA_HIDE_UPDATE_MESSAGE
  if (!checkResult || checkResult.status !== 'ok' || shouldHide || !checkResult.data.outdated) {
    return
  }

  let boxHeight = 3
  let majorText = ''

  const currentVersionInstalled = checkResult.data.previous_version
  const latestVersionAvailable = checkResult.data.current_version

  const command = isPrismaInstalledGlobally === 'npm' ? 'npm i -g' : 'npm i'
  const prismaCLICommand = `${command} prisma-kb@${checkResult.data.release_tag}`

  try {
    const [majorInstalled] = currentVersionInstalled.split('.')
    const [majorLatest] = latestVersionAvailable.split('.')

    if (majorInstalled < majorLatest) {
      majorText = `\nThis is a major update - please follow the guide at\nhttps://pris.ly/d/major-version-upgrade\n\n`
      boxHeight = boxHeight + 4
    }
  } catch (e) {}

  const boxText = `\n${blue(
    'Update available',
  )} ${currentVersionInstalled} -> ${latestVersionAvailable}\n${majorText}Run the following to update
  ${bold(prismaCLICommand)}`

  const boxedMessage = drawBox({
    height: boxHeight,
    width: 59,
    str: boxText,
    horizontalPadding: 2,
  })

  console.error(boxedMessage)
}
