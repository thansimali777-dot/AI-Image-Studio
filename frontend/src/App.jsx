
import { useEffect, useRef, useState } from 'react'
import './App.css'

const statusLabels = {
  waiting: 'Waiting',
  processing: 'Processing',
  completed: 'Completed',
  failed: 'Failed',
}

function App() {
  const [images, setImages] = useState([])
  const [prompt, setPrompt] = useState('')
  const [isGenerating, setIsGenerating] = useState(false)
  const generationInProgress = useRef(false)
  const nextImageId = useRef(0)
  const objectUrls = useRef(new Set())
  const activeController = useRef(null)
  const cameraInputRef = useRef(null)
  const isMounted = useRef(true)
  const [isDragging, setIsDragging] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    isMounted.current = true
    const activeObjectUrls = objectUrls.current

    return () => {
      isMounted.current = false
      activeController.current?.abort()
      activeObjectUrls.forEach((objectUrl) => URL.revokeObjectURL(objectUrl))
      activeObjectUrls.clear()
    }
  }, [])

  const completedCount = images.filter(
    (image) => image.status === 'completed',
  ).length

  const failedCount = images.filter(
    (image) => image.status === 'failed',
  ).length

  const processedCount = completedCount + failedCount
  const remainingCount = images.length - processedCount

  const progressPercent = images.length
    ? Math.round((processedCount / images.length) * 100)
    : 0

  const processingImage = images.find(
    (image) => image.status === 'processing',
  )

  const resultImages = images.filter((image) => image.resultUrl)

  function createTrackedObjectUrl(fileOrBlob) {
    const objectUrl = URL.createObjectURL(fileOrBlob)
    objectUrls.current.add(objectUrl)
    return objectUrl
  }

  function revokeTrackedObjectUrl(objectUrl) {
    if (!objectUrl || !objectUrls.current.has(objectUrl)) return

    URL.revokeObjectURL(objectUrl)
    objectUrls.current.delete(objectUrl)
  }

  function updateImage(imageId, updates) {
    if (!isMounted.current) return

    setImages((currentImages) =>
      currentImages.map((image) =>
        image.id === imageId ? { ...image, ...updates } : image,
      ),
    )
  }

  function isSupportedImage(file) {
    const supportedTypes = ['image/png', 'image/jpeg']
    const hasSupportedType = supportedTypes.includes(file.type)
    const hasSupportedExtension = /\.(png|jpe?g)$/i.test(file.name)
    const hasGenericType =
      !file.type || file.type === 'application/octet-stream'

    return hasSupportedType || (hasGenericType && hasSupportedExtension)
  }

  function addImages(fileList) {
    if (generationInProgress.current || !fileList?.length) return

    const files = Array.from(fileList)
    const newImages = []
    const rejectedNames = []

    files.forEach((file) => {
      if (!isSupportedImage(file)) {
        rejectedNames.push(file.name)
        return
      }

      const previewUrl = createTrackedObjectUrl(file)

      nextImageId.current += 1

      newImages.push({
        id: nextImageId.current,
        file,
        previewUrl,
        resultUrl: null,
        status: 'waiting',
        error: '',
      })
    })

    if (newImages.length) {
      setImages((currentImages) => [...currentImages, ...newImages])
    }

    if (rejectedNames.length) {
      setError(
        `Unsupported image format: ${rejectedNames.join(', ')}. Use PNG, JPG, or JPEG.`,
      )
    } else if (newImages.length) {
      setError('')
    }
  }

  function handleFileChange(event) {
    addImages(event.target.files)
    event.target.value = ''
  }

  function handleDrop(event) {
    event.preventDefault()
    setIsDragging(false)
    addImages(event.dataTransfer.files)
  }

  function removeImage(imageId) {
    if (generationInProgress.current) return

    const imageToRemove = images.find((image) => image.id === imageId)

    if (!imageToRemove) return

    revokeTrackedObjectUrl(imageToRemove.previewUrl)
    revokeTrackedObjectUrl(imageToRemove.resultUrl)

    setImages((currentImages) =>
      currentImages.filter((image) => image.id !== imageId),
    )
  }

  async function getResponseErrorMessage(response) {
    const responseText = await response.text()
    const fallbackMessage = `Image editing failed (${response.status}).`

    if (!responseText) return fallbackMessage

    try {
      const responseData = JSON.parse(responseText)
      const detail = responseData?.detail

      if (typeof detail === 'string') return detail

      if (Array.isArray(detail)) {
        return detail
          .map((item) => item?.msg || JSON.stringify(item))
          .join('; ')
      }

      if (detail) return JSON.stringify(detail)

      if (typeof responseData?.message === 'string') {
        return responseData.message
      }

      if (typeof responseData?.error === 'string') {
        return responseData.error
      }
    } catch {
      return responseText
    }

    return fallbackMessage
  }

  async function processImage(image, imagePrompt, signal) {
    updateImage(image.id, {
      status: 'processing',
      error: '',
    })

    let resultUrl = null

    try {
      const formData = new FormData()

      formData.append('image', image.file)
      formData.append('prompt', imagePrompt)

      let response

      try {
        response = await fetch('https://ai-image-studio-backend-vsf2.onrender.com/edit', {
          method: 'POST',
          body: formData,
          signal,
        })
      } catch {
      throw new Error(
        'Could not connect to the AI Image Studio backend. Please try again.',
      )
      }

      if (!response.ok) {
        throw new Error(await getResponseErrorMessage(response))
      }

      const imageBlob = await response.blob()

      if (!isMounted.current) return

      resultUrl = createTrackedObjectUrl(imageBlob)

      revokeTrackedObjectUrl(image.resultUrl)

      updateImage(image.id, {
        resultUrl,
        status: 'completed',
        error: '',
      })

      resultUrl = null
    } catch (processingError) {
      revokeTrackedObjectUrl(resultUrl)

      if (!isMounted.current) return

      updateImage(image.id, {
        status: 'failed',
        error:
          processingError instanceof Error
            ? processingError.message
            : 'Image editing failed. Please try again.',
      })
    }
  }

  async function processImages(imagesToProcess, imagePrompt) {
    if (generationInProgress.current) return

    generationInProgress.current = true
    setIsGenerating(true)

    const controller = new AbortController()
    activeController.current = controller

    try {
      for (const image of imagesToProcess) {
        if (controller.signal.aborted) break

        await processImage(image, imagePrompt, controller.signal)
      }
    } catch (processingError) {
      if (isMounted.current) {
        setError(
          processingError instanceof Error
            ? processingError.message
            : 'Batch processing failed. Please try again.',
        )
      }
    } finally {
      generationInProgress.current = false

      if (activeController.current === controller) {
        activeController.current = null
      }

      if (isMounted.current) {
        setIsGenerating(false)
      }
    }
  }

  async function handleGenerateAll() {
    if (generationInProgress.current) return

    setError('')

    const waitingImages = images.filter(
      (image) => image.status === 'waiting',
    )

    if (!waitingImages.length) {
      setError('No waiting images. Add more images or retry failed images.')
      return
    }

    const imagePrompt = prompt.trim()

    if (!imagePrompt) {
      setError('Describe how you would like to edit your images.')
      return
    }

    await processImages(waitingImages, imagePrompt)
  }

  async function handleRetry(imageId) {
    if (generationInProgress.current) return

    const image = images.find((item) => item.id === imageId)

    if (!image || image.status !== 'failed') return

    const imagePrompt = prompt.trim()

    if (!imagePrompt) {
      setError('Enter a prompt before retrying this image.')
      return
    }

    setError('')
    await processImages([image], imagePrompt)
  }

  function handleDownload(image) {
    if (!image.resultUrl) return

    const extensionIndex = image.file.name.lastIndexOf('.')

    const baseName =
      extensionIndex > 0
        ? image.file.name.slice(0, extensionIndex)
        : image.file.name

    const link = document.createElement('a')

    link.href = image.resultUrl
    link.download = `${baseName}-edited.png`

    document.body.appendChild(link)
    link.click()
    link.remove()
  }

  return (
    <div className="app-shell">
      <header className="site-header">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none">
              <path
                d="M12 2.8 14.2 9.8 21.2 12 14.2 14.2 12 21.2 9.8 14.2 2.8 12 9.8 9.8 12 2.8Z"
                fill="currentColor"
              />
              <path
                d="m19 2 .7 2.3L22 5l-2.3.7L19 8l-.7-2.3L16 5l2.3-.7L19 2Z"
                fill="currentColor"
              />
            </svg>
          </span>

          <span className="brand-name">AI Image Studio</span>
        </div>

        <div className="header-note">
          <span className="header-note-dot" />
          Creative workspace
        </div>
      </header>

      <main className="app-main">
        <section className="intro">
          <p className="eyebrow">
            <span className="eyebrow-line" />
            YOUR AI CREATIVE WORKSPACE
          </p>

          <h1>Your ideas, reimagined.</h1>

          <p className="intro-description">
            Transform your images with AI
          </p>
        </section>

        <div className="studio-layout">
          <section
            className="editor-panel"
            aria-labelledby="editor-heading"
          >
            <div className="panel-heading">
              <div>
                <p className="panel-kicker">IMAGE EDITOR</p>
                <h2 id="editor-heading">Create your image</h2>
              </div>

              <span className="step-badge">01</span>
            </div>

            <p className="panel-description">
              Start with an image, then tell us what you want to change.
            </p>

            <div className="form-section">
              <label className="field-label">
                Source image <span>Required</span>
              </label>

              {/* Gallery upload input */}
              <input
                id="image-upload"
                className="visually-hidden"
                type="file"
                accept="image/png,image/jpeg,.png,.jpg,.jpeg"
                multiple
                disabled={isGenerating}
                onChange={handleFileChange}
              />

              {/* Camera capture input */}
              <input
                ref={cameraInputRef}
                id="camera-capture"
                className="visually-hidden"
                type="file"
                accept="image/*"
                capture="environment"
                disabled={isGenerating}
                onChange={handleFileChange}
              />

              {/* Upload from gallery */}
              <label
                className={`upload-zone ${isDragging ? 'is-dragging' : ''} ${images.length ? 'has-image' : ''}`}
                htmlFor="image-upload"
                onDragOver={(event) => {
                  event.preventDefault()

                  if (!generationInProgress.current) {
                    setIsDragging(true)
                  }
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
              >
                {images.length ? (
                  <>
                    <span className="uploaded-thumbnail">
                      <img src={images[0].previewUrl} alt="" />
                    </span>

                    <span className="upload-copy">
                      <strong className="uploaded-file-name">
                        {images.length} image
                        {images.length === 1 ? '' : 's'} selected
                      </strong>

                      <span>Click or drop to add more</span>

                      <small>PNG, JPG, or JPEG</small>
                    </span>

                    <span className="replace-label">Add more</span>
                  </>
                ) : (
                  <>
                    <span className="upload-icon" aria-hidden="true">
                      <svg viewBox="0 0 24 24" fill="none">
                        <path
                          d="M12 16V4m0 0L7.5 8.5M12 4l4.5 4.5M5 14.5v3A2.5 2.5 0 0 0 7.5 20h9a2.5 2.5 0 0 0 2.5-2.5v-3"
                          stroke="currentColor"
                          strokeWidth="1.7"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </span>

                    <span className="upload-copy">
                      <strong>Upload an existing photo</strong>
                      <span>Select from your gallery or browse files</span>
                      <small>PNG, JPG, or JPEG</small>
                    </span>
                  </>
                )}
              </label>

              {/* Take a photo */}
              <button
                className="camera-capture-button"
                type="button"
                disabled={isGenerating}
                onClick={() => cameraInputRef.current?.click()}
              >
                <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path
                    d="M4 7h3l1.5-2h7L17 7h3v12H4V7Z"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinejoin="round"
                  />
                  <circle
                    cx="12"
                    cy="13"
                    r="3.5"
                    stroke="currentColor"
                    strokeWidth="1.6"
                  />
                </svg>

                Take a Photo
              </button>

              {images.length > 0 && (
                <div
                  className="selected-image-list"
                  style={{
                    display: 'grid',
                    gap: '8px',
                    maxHeight: '280px',
                    marginTop: '12px',
                    overflowY: 'auto',
                  }}
                >
                  {images.map((image) => (
                    <div
                      key={image.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '9px',
                        minWidth: 0,
                        padding: '8px',
                        background: '#fafbfe',
                        border: '1px solid #e8ebf2',
                        borderRadius: '9px',
                      }}
                    >
                      <img
                        src={image.previewUrl}
                        alt=""
                        style={{
                          width: '42px',
                          height: '42px',
                          flex: '0 0 auto',
                          objectFit: 'cover',
                          borderRadius: '7px',
                        }}
                      />

                      <div style={{ minWidth: 0, flex: 1 }}>
                        <strong
                          title={image.file.name}
                          style={{
                            display: 'block',
                            overflow: 'hidden',
                            color: '#343e56',
                            fontSize: '10px',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {image.file.name}
                        </strong>

                        <span
                          className={`preview-tag ${image.status === 'completed' ? 'result-tag' : 'source-tag'}`}
                          role="status"
                          aria-live="polite"
                          style={
                            image.status === 'failed'
                              ? {
                                  display: 'inline-block',
                                  marginTop: '5px',
                                  color: '#a03d4d',
                                  background: '#fff0f1',
                                }
                              : {
                                  display: 'inline-block',
                                  marginTop: '5px',
                                }
                          }
                        >
                          {statusLabels[image.status]}
                        </span>

                        {image.error && (
                          <small
                            role="alert"
                            style={{
                              display: 'block',
                              marginTop: '4px',
                              color: '#a03d4d',
                              fontSize: '10px',
                              lineHeight: 1.4,
                              overflowWrap: 'anywhere',
                            }}
                          >
                            {image.error}
                          </small>
                        )}
                      </div>

                      {image.status === 'failed' && (
                        <button
                          className="replace-label"
                          type="button"
                          disabled={isGenerating}
                          onClick={() => handleRetry(image.id)}
                          aria-label={`Retry ${image.file.name}`}
                          style={{
                            border: 0,
                            cursor: isGenerating ? 'not-allowed' : 'pointer',
                          }}
                        >
                          Retry
                        </button>
                      )}

                      <button
                        className="replace-label"
                        type="button"
                        disabled={isGenerating}
                        onClick={() => removeImage(image.id)}
                        aria-label={`Remove ${image.file.name}`}
                        style={{
                          border: 0,
                          cursor: isGenerating ? 'not-allowed' : 'pointer',
                        }}
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="form-section prompt-section">
              <label className="field-label" htmlFor="edit-prompt">
                Describe your edit <span>Required</span>
              </label>

              <textarea
                id="edit-prompt"
                value={prompt}
                disabled={isGenerating}
                onChange={(event) => {
                  setPrompt(event.target.value)

                  if (error) {
                    setError('')
                  }
                }}
                placeholder="Describe the changes you want to see..."
                rows="5"
              />

              <p className="field-hint">
                Be specific about the style, colors, or details you want.
              </p>
            </div>

            <button
              className="generate-button"
              type="button"
              onClick={handleGenerateAll}
              disabled={isGenerating}
            >
              {isGenerating ? (
                <span className="spinner" aria-hidden="true" />
              ) : (
                <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path
                    d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3Z"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinejoin="round"
                  />
                  <path
                    d="m19 15 .8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15Z"
                    fill="currentColor"
                  />
                </svg>
              )}

              {isGenerating
                ? 'Processing Images...'
                : 'Generate All Images'}

              {!isGenerating && (
                <span className="button-arrow">→</span>
              )}
            </button>

            {images.length > 0 && (
              <div style={{ marginTop: '14px' }}>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    marginBottom: '6px',
                    color: '#737d91',
                    fontSize: '10px',
                  }}
                >
                  <span>
                    {processedCount} of {images.length} processed
                  </span>

                  <span>{progressPercent}%</span>
                </div>

                <div
                  aria-live="polite"
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: '6px',
                    marginBottom: '8px',
                    color: '#737d91',
                    fontSize: '9px',
                  }}
                >
                  <span>Completed: {completedCount}</span>
                  <span>Failed: {failedCount}</span>
                  <span>Remaining: {remainingCount}</span>
                </div>

                <div
                  role="progressbar"
                  aria-label="Batch processing progress"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={progressPercent}
                  style={{
                    height: '7px',
                    overflow: 'hidden',
                    background: '#e8ebf2',
                    borderRadius: '99px',
                  }}
                >
                  <div
                    style={{
                      width: `${progressPercent}%`,
                      height: '100%',
                      background:
                        'linear-gradient(105deg, #586df0, #8659e9)',
                      borderRadius: '99px',
                      transition: 'width 180ms ease',
                    }}
                  />
                </div>
              </div>
            )}

            {isGenerating && (
              <p className="loading-message" role="status">
                {processingImage
                  ? `Processing ${processingImage.file.name}...`
                  : 'Preparing your images...'}
              </p>
            )}

            {error && (
              <p className="error-message" role="alert">
                <span aria-hidden="true">!</span>
                {error}
              </p>
            )}

            <p className="privacy-note">
              Images are sent to the AI editing service one at a time.
            </p>
          </section>

          <section className="preview-grid" aria-label="Image previews">
            <article className="preview-card">
              <div className="preview-heading">
                <div className="preview-title-group">
                  <span className="preview-number">01</span>

                  <div>
                    <h2>Original image</h2>

                    <p>
                      {images.length
                        ? images.length === 1
                          ? 'Your uploaded source'
                          : `${images.length} uploaded sources`
                        : 'Your uploaded source'}
                    </p>
                  </div>
                </div>

                <span className="preview-tag source-tag">SOURCE</span>
              </div>

              <div className="preview-stage">
                {images[0] ? (
                  <img
                    className="preview-image"
                    src={images[0].previewUrl}
                    alt={`Original upload: ${images[0].file.name}`}
                  />
                ) : (
                  <div className="empty-state">
                    <span className="empty-icon" aria-hidden="true">
                      <svg viewBox="0 0 24 24" fill="none">
                        <rect
                          x="3.5"
                          y="4.5"
                          width="17"
                          height="15"
                          rx="2.5"
                          stroke="currentColor"
                          strokeWidth="1.5"
                        />

                        <circle
                          cx="9"
                          cy="10"
                          r="1.5"
                          fill="currentColor"
                        />

                        <path
                          d="m5 17 4.5-4 3 2 2.5-2 4 4"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </span>

                    <strong>Your original image</strong>
                    <span>Upload an image to see it here</span>
                  </div>
                )}
              </div>

              <div className="preview-footer">
                <span>
                  {images.length
                    ? `${images[0].file.name}${images.length > 1 ? ` + ${images.length - 1} more` : ''}`
                    : 'No image selected'}
                </span>

                <span className="preview-footer-status">
                  <span
                    className={
                      images.length ? 'status-dot ready' : 'status-dot'
                    }
                  />

                  {images.length ? 'Ready' : 'Waiting'}
                </span>
              </div>
            </article>

            {resultImages.length ? (
              resultImages.map((image, index) => (
                <article
                  className="preview-card result-card"
                  key={image.id}
                >
                  <div className="preview-heading">
                    <div className="preview-title-group">
                      <span className="preview-number result-number">
                        {String(index + 1).padStart(2, '0')}
                      </span>

                      <div>
                        <h2>Generated result</h2>
                        <p title={image.file.name}>{image.file.name}</p>
                      </div>
                    </div>

                    <span className="preview-tag result-tag">RESULT</span>
                  </div>

                  <div className="preview-stage result-stage">
                    <img
                      className="preview-image"
                      src={image.resultUrl}
                      alt={`Edited result for ${image.file.name}`}
                    />
                  </div>

                  <button
                    className="download-button"
                    type="button"
                    onClick={() => handleDownload(image)}
                    aria-label={`Download edited image for ${image.file.name}`}
                  >
                    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                      <path
                        d="M12 4v11m0 0 4-4m-4 4-4-4M5 17v2a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-2"
                        stroke="currentColor"
                        strokeWidth="1.7"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>

                    Download Image
                  </button>
                </article>
              ))
            ) : (
              <article className="preview-card result-card">
                <div className="preview-heading">
                  <div className="preview-title-group">
                    <span className="preview-number result-number">
                      02
                    </span>

                    <div>
                      <h2>Generated result</h2>
                      <p>Your transformed image</p>
                    </div>
                  </div>

                  <span className="preview-tag result-tag">RESULT</span>
                </div>

                <div className="preview-stage result-stage">
                  {processingImage ? (
                    <div className="empty-state" role="status">
                      <span
                        className="spinner large-spinner"
                        aria-hidden="true"
                      />

                      <strong>Creating your image</strong>
                      <span>{processingImage.file.name}</span>
                    </div>
                  ) : (
                    <div className="empty-state">
                      <span
                        className="empty-icon result-empty-icon"
                        aria-hidden="true"
                      >
                        <svg viewBox="0 0 24 24" fill="none">
                          <path
                            d="M12 3.5v17m8.5-8.5h-17"
                            stroke="currentColor"
                            strokeWidth="1.5"
                            strokeLinecap="round"
                          />

                          <circle
                            cx="12"
                            cy="12"
                            r="8.5"
                            stroke="currentColor"
                            strokeWidth="1.5"
                          />
                        </svg>
                      </span>

                      <strong>Your result will appear here</strong>
                      <span>Generated images will be shown here</span>
                    </div>
                  )}
                </div>

                <button
                  className="download-button"
                  type="button"
                  disabled
                >
                  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path
                      d="M12 4v11m0 0 4-4m-4 4-4-4M5 17v2a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-2"
                      stroke="currentColor"
                      strokeWidth="1.7"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>

                  Download Image
                </button>
              </article>
            )}
          </section>
        </div>
      </main>

      <footer className="site-footer">
        <span>AI Image Studio</span>
        <span>Made for creative exploration</span>
      </footer>
    </div>
  )
}

export default App
