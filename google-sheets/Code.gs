const EXPORT_SECRET = 'PUT_THE_SAME_RANDOM_SECRET_HERE';

function doPost(e) {
  try {
    const data = JSON.parse(e.postData.contents || '{}');
    if (!EXPORT_SECRET || EXPORT_SECRET === 'PUT_THE_SAME_RANDOM_SECRET_HERE' ||
        data.secret !== EXPORT_SECRET) {
      return json_({ success: false, error: 'Unauthorized' });
    }
    if (!Array.isArray(data.headers) || !Array.isArray(data.rows) ||
        data.rows.length > 10000 || data.headers.length !== 10) {
      return json_({ success: false, error: 'Invalid data' });
    }

    const stamp = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm');
    const spreadsheet = SpreadsheetApp.create('سند - بيانات الطلاب - ' + stamp);
    const sheet = spreadsheet.getSheets()[0];
    sheet.setName('طلبات المساعدة');

    const safe = value => {
      if (value === null || value === undefined) return '';
      if (value instanceof Date) return value;
      const s = String(value);
      return [61, 43, 64, 45, 9, 13].includes(s.charCodeAt(0)) ? "'" + s : s;
    };
    const values = [data.headers, ...data.rows.map(row =>
      Array.from({ length: data.headers.length }, (_, i) => safe(row[i]))
    )];

    if (values.length) {
      sheet.getRange(1, 1, values.length, data.headers.length).setValues(values);
      sheet.setFrozenRows(1);
      sheet.getRange(1, 1, 1, data.headers.length).setFontWeight('bold');
      sheet.getRange(1, 1, values.length, data.headers.length).setWrap(true);
      sheet.getDataRange().createFilter();
      sheet.autoResizeColumns(1, data.headers.length);
    }
    return json_({ success: true, url: spreadsheet.getUrl(), count: data.rows.length });
  } catch (err) {
    return json_({ success: false, error: 'Could not create spreadsheet' });
  }
}

function json_(value) {
  return ContentService.createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}
