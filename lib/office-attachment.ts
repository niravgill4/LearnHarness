export const OFFICE_UPLOAD_LIMIT = 4 * 1024 * 1024;
export const POWERPOINT_BUCKET = "study-powerpoints";
export const POWERPOINT_LIMIT = 50 * 1024 * 1024;
export const POWERPOINT_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

export function officeFormat(name: string) {
	const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
	return extension === "pptx" || extension === "docx" || extension === "xlsx" ? extension : undefined;
}
