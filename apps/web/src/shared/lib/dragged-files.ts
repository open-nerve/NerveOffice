/** 拖着的有文件：拖动途中浏览器只给类型，松手时才给得出文件 */
export function carriesFiles(data: Pick<DataTransfer, 'types' | 'files'>): boolean {
  return data.types.includes('Files') || data.files.length > 0
}
