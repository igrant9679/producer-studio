// Job kind -> handler wiring.
import { produceAssemble, produceScript } from '../ai/produce'
import { produceRough } from '../ai/roughCut'
import { ensureTranscript, synthesizeToAsset, transcribeAsset } from '../ai/speech'
import { processAsset } from '../media/process'
import { detectScenes } from '../media/scenes'
import { removeBackground } from '../media/bgremove'
import { sketchPicture } from '../media/sketch'
import { denoiseClip } from '../media/denoise'
import { polishVoice } from '../media/voice'
import { stabiliseClip } from '../media/stabilise'
import { makeSmoothCopy } from '../media/smooth'
import { assetRecord } from '../dto'
import { exportRender } from '../render/export'
import { failAsset, reopenAsset } from '../services/asset-recovery'
import { copyAssetJob } from '../services/library'
import { customizeLibraryJob, makeLibraryJob } from '../services/media-library'
import { projectMusicJob } from '../services/project-music'
import { recordingCutJob } from '../ai/recording'
import { recipeRunJob } from '../ai/recipes'
import { shortsJob } from '../ai/shorts'
import { postWordsJob } from '../ai/postWords'
import { thumbsJob } from '../ai/thumbnails'
import { picturesJob } from '../ai/postPictures'
import { sendPicturesJob } from '../publisher'
import { trackJob } from '../media/track'
import { conversationJob } from '../media/conversation'
import { recordingGraphicsJob } from '../ai/graphics'
import { recordingPictureJob, recordingPictureRenderJob } from '../ai/graphicPicture'
import { exportCheckJob } from '../render/finishCheck'
import { exportLookJob } from '../render/finishLook'
import { websiteJob } from '../media/website'
import { brandSiteJob } from '../media/brandPage'
import { importJob } from '../media/linkImport'
import { cutawayJob } from '../media/cutaway'
import { recordScriptJob } from '../ai/recordScript'
import { translateCaptionsJob } from '../ai/translateCaptions'
import { dubJob } from '../ai/dub'
import { sendJob } from '../publisher'
import { limitMessage, registerHandler, stopReason } from './worker'

let done = false

export function registerHandlers() {
  if (done) return
  done = true
  registerHandler('asset.process', async (jc) => {
    const { assetId } = jc.job.input as { assetId: string }
    try {
      const row = await processAsset(assetId, jc)
      return { asset: assetRecord(row) }
    } catch (err) {
      // stopped for running too long: the clip says so, not "cancelled"
      const why = limitMessage(jc.signal)
      if (why) await failAsset(assetId, ['processing', 'error'], why).catch(() => undefined)
      // stopped for a restart: the job is queued again, so the clip is still on its way
      if (stopReason(jc.signal)?.kind === 'shutdown') await reopenAsset(assetId).catch(() => undefined)
      throw err
    }
  })
  registerHandler('ai.transcribe', async (jc) => {
    const { assetId, language, keep } = jc.job.input as { assetId: string; language?: string; keep?: boolean }
    // keep: the transcript it has stays, its words timed by the sound
    if (keep) return { assetId, transcript: await ensureTranscript(assetId, jc, { exact: true }) }
    const r = await transcribeAsset(assetId, language, jc)
    return { assetId, transcript: r.transcript, ...(r.cpu ? { cpu: r.cpu } : {}) }
  })
  registerHandler('ai.tts', async (jc) => {
    const i = jc.job.input as { workspaceId: string; projectId?: string; text: string; voice: string; speed?: number; name?: string; emotion?: string }
    const r = await synthesizeToAsset({ ...i, userId: jc.job.userId, jobId: jc.job.id }, jc)
    return { asset: r.asset, duration: r.duration }
  })
  registerHandler('ai.produce.script', produceScript)
  registerHandler('ai.produce.rough', produceRough)
  registerHandler('ai.produce.assemble', produceAssemble)
  registerHandler('export.render', exportRender)
  registerHandler('media.scenes', detectScenes)
  registerHandler('media.stabilise', stabiliseClip)
  registerHandler('media.denoise', denoiseClip)
  registerHandler('media.voice', polishVoice)
  registerHandler('media.bgremove', removeBackground)
  registerHandler('media.track', trackJob)
  registerHandler('media.conversation', conversationJob)
  registerHandler('media.smooth', makeSmoothCopy)
  registerHandler('media.sketch', sketchPicture)
  registerHandler('asset.copy', copyAssetJob)
  registerHandler('library.make', makeLibraryJob)
  registerHandler('library.custom', customizeLibraryJob)
  registerHandler('project.music', projectMusicJob)
  registerHandler('ai.recording.cut', recordingCutJob)
  registerHandler('ai.recording.shorts', shortsJob)
  registerHandler('recipe.run', recipeRunJob)
  registerHandler('ai.recording.graphics', recordingGraphicsJob)
  registerHandler('ai.recording.picture', recordingPictureJob)
  registerHandler('ai.recording.picture.render', recordingPictureRenderJob)
  registerHandler('export.check', exportCheckJob)
  registerHandler('export.look', exportLookJob)
  registerHandler('media.website', websiteJob)
  registerHandler('brand.site', brandSiteJob)
  registerHandler('media.import', importJob)
  registerHandler('media.cutaway', cutawayJob)
  registerHandler('ai.record.script', recordScriptJob)
  registerHandler('ai.captions.translate', translateCaptionsJob)
  registerHandler('ai.dub', dubJob)
  registerHandler('publisher.send', sendJob)
  registerHandler('ai.export.post', postWordsJob)
  registerHandler('ai.export.thumbs', thumbsJob)
  registerHandler('ai.export.pictures', picturesJob)
  registerHandler('publisher.pictures', sendPicturesJob)
}
