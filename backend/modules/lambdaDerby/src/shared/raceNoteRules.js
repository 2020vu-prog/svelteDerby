/**
 * Who may change a race note. The backend enforces this; the frontend uses it
 * to decide which buttons to show.
 *
 * @typedef {{emailHash: string, isPower: boolean}} NoteViewer
 */
const MAX_NOTE_LENGTH = 500;

/** Written notes can be changed by their author or a power user. */
function canEditNote(note, { emailHash, isPower }) {
    return (
        note.kind === "user" &&
        Boolean(isPower || (emailHash && emailHash === note.createdBy))
    );
}

/** As editing, but a power user can also remove automatic notes. */
function canDeleteNote(note, viewer) {
    return Boolean(viewer.isPower) || canEditNote(note, viewer);
}

module.exports = { MAX_NOTE_LENGTH, canEditNote, canDeleteNote };
