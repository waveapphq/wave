/**
 * Profile CRUD action hooks
 *
 * Manages modal state and handlers for creating, editing,
 * deleting, and duplicating profiles.
 */

import { useCallback, useState } from 'react'
import type { Profile as ModalProfile, ProfileFormData } from '@/features/profiles/components/profile-form-modal'
import type { WaveType } from '@/features/profiles/components/profile-form-modal/types'
import { useToast } from '@/components/ui/toast'
import {
  fetchProfile,
  fetchProfileTypeSchema,
  createProfile,
  updateProfile,
  deleteProfile,
  duplicateProfile,
} from '@/features/profiles/api/crud'
import type {
  Profile,
  Environment,
  ProfileTypeSchemaField,
} from '@/features/profiles/api/types'
import {
  apiProfileToModalProfile,
  parametersToAllConfigs,
} from './transforms'
import { alreadyReported } from '@/lib/already-reported'
import { toFailureDetail } from '@/lib/failure-detail'
import { ENVIRONMENTS_UNAVAILABLE, ENVIRONMENTS_UNAVAILABLE_TOAST } from './refusal-copy'

interface DeclaredFields {
  types: Record<string, WaveType>
  secrets: ReadonlySet<string>
}

const NO_DECLARED_FIELDS: DeclaredFields = { types: {}, secrets: new Set() }

/** The fields a typed profile declares: the type a field it holds no value for takes (K8SPROF-6), and its secret ones. */
async function declaredFields(type: string): Promise<DeclaredFields> {
  if (type.toLowerCase() === 'custom') return NO_DECLARED_FIELDS
  try {
    const schema = await fetchProfileTypeSchema(type)
    return {
      types: Object.fromEntries(schema.fields.map((field) => [field.name, field.type])),
      secrets: new Set(schema.fields.filter((field) => field.secret).map((field) => field.name)),
    }
  } catch {
    // An unreadable schema leaves each row to the type and secret flag its stored values show.
    return NO_DECLARED_FIELDS
  }
}

export interface ModalState {
  modalOpen: boolean
  modalMode: 'create' | 'edit'
  editingProfile: ModalProfile | undefined
  modalLoading: boolean
  modalError: string | undefined
}

export interface DeleteState {
  deleteDialogOpen: boolean
  profileToDelete: Profile | null
  deleteLoading: boolean
}

export interface UseProfilesActionsReturn extends ModalState, DeleteState {
  handleNewProfile: () => void
  handleEditProfile: (profileId: string) => void
  handleDeleteProfile: (profileId: string) => void
  handleConfirmDelete: () => void
  handleCloseDeleteDialog: () => void
  handleModalClose: () => void
  handleModalSubmit: (data: ProfileFormData) => void
  handleDuplicateProfile: (profileId: string) => void
  handleFetchTypeSchema: (type: string) => Promise<ProfileTypeSchemaField[]>
}

export function useProfilesActions(
  profiles: Profile[],
  environments: Environment[],
  environmentsFailed: boolean,
  loadData: () => void,
  rereadEnvironments: () => Promise<Environment[]> = () => Promise.resolve(environments)
): UseProfilesActionsReturn {
  const { warning, error: toastError } = useToast()

  // Modal state
  const [modalOpen, setModalOpen] = useState(false)
  const [modalMode, setModalMode] = useState<'create' | 'edit'>('create')
  const [editingProfile, setEditingProfile] = useState<ModalProfile | undefined>(undefined)
  const [modalLoading, setModalLoading] = useState(false)
  const [modalError, setModalError] = useState<string | undefined>(undefined)

  // Delete confirmation dialog state
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [profileToDelete, setProfileToDelete] = useState<Profile | null>(null)
  const [deleteLoading, setDeleteLoading] = useState(false)

  const handleNewProfile = useCallback(() => {
    // A failed environments read is not an empty environments list.
    if (environmentsFailed) {
      toastError(ENVIRONMENTS_UNAVAILABLE_TOAST, 'New Profile Not Created')
      return
    }
    // Cannot create profiles without environments
    if (environments.length === 0) {
      warning('Please create at least one environment in Settings before creating profiles.', 'No Environments')
      return
    }
    setModalMode('create')
    setEditingProfile(undefined)
    setModalError(undefined)
    setModalOpen(true)
    // The window shows the list there is until the answer comes.
    rereadEnvironments().catch(alreadyReported)
  }, [environments, environmentsFailed, warning, toastError, rereadEnvironments])

  // The row action cannot await, so a failed read is reported in a toast.
  const handleEditProfile = useCallback((profileId: string): void => {
    if (environmentsFailed) {
      toastError(ENVIRONMENTS_UNAVAILABLE_TOAST, 'Profile Not Opened for Editing')
      return
    }
    setModalMode('edit')
    setModalError(undefined)
    // The form holds the values of the environments it is built from, so it waits for the list of now.
    Promise.all([fetchProfile(profileId), rereadEnvironments()])
      .then(async ([profile, latest]) => {
        const declared = await declaredFields(profile.type)
        setEditingProfile(apiProfileToModalProfile(profile, latest, declared.types, declared.secrets))
        setModalOpen(true)
      })
      .catch((err: unknown) => {
        console.error('Failed to load profile for edit:', err)
        toastError(toFailureDetail(err).message, 'Profile Not Opened')
      })
  }, [environmentsFailed, toastError, rereadEnvironments])

  // Request to delete a profile - shows confirmation dialog
  const handleDeleteProfile = useCallback(
    (profileId: string) => {
      // Find the profile to get its name for the confirmation dialog
      const profile = profiles.find((p) => p.id === profileId)
      if (profile) {
        setProfileToDelete(profile)
        setDeleteDialogOpen(true)
      }
    },
    [profiles]
  )

  // Confirming closes the dialog, so both the refusal and the failure report at the gesture.
  const handleConfirmDelete = useCallback((): void => {
    if (!profileToDelete) return
    // Dialogs are portalled, so they outlive the inert region the block draws over the page.
    if (environmentsFailed) {
      toastError(ENVIRONMENTS_UNAVAILABLE_TOAST, 'Profile Not Deleted')
      return
    }
    setDeleteLoading(true)
    deleteProfile(profileToDelete.id)
      .then(() => {
        setDeleteDialogOpen(false)
        setProfileToDelete(null)
        setModalOpen(false)
        loadData()
      })
      .finally(() => setDeleteLoading(false))
      .catch((err: unknown) => {
        console.error('Failed to delete profile:', err)
        toastError(err instanceof Error ? err.message : 'Failed to delete profile', 'Delete Failed')
      })
  }, [profileToDelete, environmentsFailed, loadData, toastError])

  // Close the delete confirmation dialog
  const handleCloseDeleteDialog = useCallback(() => {
    if (!deleteLoading) {
      setDeleteDialogOpen(false)
      setProfileToDelete(null)
    }
  }, [deleteLoading])

  const handleModalClose = useCallback(() => {
    setModalOpen(false)
    setEditingProfile(undefined)
    setModalError(undefined)
  }, [])

  // The form's Save button cannot await, so a failed write lands on the
  // modal's own error line.
  const handleModalSubmit = useCallback(
    (data: ProfileFormData): void => {
      // Saving now would write a config built from environments that never arrived.
      if (environmentsFailed) {
        setModalError(ENVIRONMENTS_UNAVAILABLE)
        return
      }
      setModalLoading(true)
      setModalError(undefined)
      const save = async (): Promise<void> => {
        try {
          // Determine the profile type for proper config formatting
          const profileType = data.type

          // Get configs for all environments (format depends on profile type)
          const environmentValues = parametersToAllConfigs(
            data.parameters,
            environments,
            profileType,
            data.declaredSecretNames
          )

          if (modalMode === 'create') {
            await createProfile({
              name: data.name,
              type: data.type,
              description: data.description,
              tags: data.tags,
              environment_values: environmentValues,
            })
          } else {
            await updateProfile(editingProfile!.id, {
              name: data.name,
              type: data.type,
              description: data.description,
              tags: data.tags,
              environment_values: environmentValues,
            })
          }
          setModalOpen(false)
          setEditingProfile(undefined)
          loadData()
        } finally {
          setModalLoading(false)
        }
      }
      save().catch((err: unknown) => {
        console.error('Failed to save profile:', err)
        setModalError(err instanceof Error ? err.message : 'Failed to save profile')
      })
    },
    [modalMode, editingProfile, environments, environmentsFailed, loadData]
  )

  const handleDuplicateProfile = useCallback(
    (profileId: string): void => {
      if (environmentsFailed) {
        toastError(ENVIRONMENTS_UNAVAILABLE_TOAST, 'Profile Not Duplicated')
        return
      }
      duplicateProfile(profileId)
        .then(loadData)
        .catch((err: unknown) => {
          console.error('Failed to duplicate profile:', err)
          toastError(toFailureDetail(err).message, 'Duplicate Failed')
        })
    },
    [environmentsFailed, loadData, toastError]
  )

  // Fetch profile type schema for default parameters
  const handleFetchTypeSchema = useCallback(async (type: string) => {
    const schema = await fetchProfileTypeSchema(type)
    return schema.fields
  }, [])

  return {
    // Modal state
    modalOpen,
    modalMode,
    editingProfile,
    modalLoading,
    modalError,
    // Delete state
    deleteDialogOpen,
    profileToDelete,
    deleteLoading,
    // Handlers
    handleNewProfile,
    handleEditProfile,
    handleDeleteProfile,
    handleConfirmDelete,
    handleCloseDeleteDialog,
    handleModalClose,
    handleModalSubmit,
    handleDuplicateProfile,
    handleFetchTypeSchema,
  }
}
