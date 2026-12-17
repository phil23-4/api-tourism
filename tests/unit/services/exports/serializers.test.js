const { csvCell, csvRow, jsonlRow } = require('../../../../src/services/exports/serializers');

describe('export serializers', () => {
  test('quotes delimiters and neutralizes spreadsheet formulas', () => {
    expect(csvCell('a,"b"')).toBe('"a,""b"""');
    expect(csvCell('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(csvCell(-100)).toBe('-100');
    expect(csvCell(null)).toBe('');
    expect(csvCell({ a: 1 })).toBe('"{""a"":1}"');
  });

  test('serializes rows by column key', () => {
    expect(
      csvRow(
        [
          { key: 'id', label: 'ID' },
          { key: 'name', label: 'Name' },
        ],
        { id: 1, name: 'A, B' }
      )
    ).toBe('1,"A, B"');
    expect(jsonlRow({ id: 1 })).toBe('{"id":1}');
  });
});
