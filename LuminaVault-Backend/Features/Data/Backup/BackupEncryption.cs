using System.Buffers.Binary;
using System.Security.Cryptography;

namespace LuminaVault.Endpoints;

// Versioned, authenticated chunks keep large backups off the managed heap. The terminal
// empty chunk authenticates EOF; each chunk binds the header, length, and sequence number.
internal static class BackupEncryption
{
    private static readonly byte[] Magic = "LVBK001\0"u8.ToArray();
    private const int ChunkSize = 65536;
    public static async Task TransformAsync(Stream source, Stream target, string password, bool encrypt, CancellationToken ct)
    {
        if (password.Length < 12) throw new InvalidDataException("Use a backup passphrase of at least 12 characters.");
        var header = new byte[32];
        if (encrypt)
        {
            Magic.CopyTo(header, 0);
            RandomNumberGenerator.Fill(header.AsSpan(8));
            await target.WriteAsync(header, ct);
        }
        else
        {
            await source.ReadExactlyAsync(header, ct);
            if (!header.AsSpan(0, 8).SequenceEqual(Magic)) throw new InvalidDataException("Unsupported encrypted backup format.");
        }
        var key = Rfc2898DeriveBytes.Pbkdf2(password, header.AsSpan(8, 16), 600_000, HashAlgorithmName.SHA256, 32);
        try
        {
            using var aes = new AesGcm(key, 16);
            var plain = new byte[ChunkSize];
            var cipher = new byte[ChunkSize];
            var tag = new byte[16];
            var length = new byte[4];
            var nonce = new byte[12];
            header.AsSpan(24, 8).CopyTo(nonce);
            var associated = new byte[40];
            header.CopyTo(associated, 0);
            for (uint index = 0; ; index = checked(index + 1))
            {
                BinaryPrimitives.WriteUInt32BigEndian(nonce.AsSpan(8), index);
                BinaryPrimitives.WriteUInt32BigEndian(associated.AsSpan(36), index);
                int count;
                if (encrypt)
                {
                    count = await source.ReadAtLeastAsync(plain, ChunkSize, false, ct);
                    BinaryPrimitives.WriteInt32BigEndian(length, count);
                    length.CopyTo(associated, 32);
                    aes.Encrypt(nonce, plain.AsSpan(0, count), cipher.AsSpan(0, count), tag, associated);
                    await target.WriteAsync(length, ct);
                    await target.WriteAsync(cipher.AsMemory(0, count), ct);
                    await target.WriteAsync(tag, ct);
                }
                else
                {
                    await source.ReadExactlyAsync(length, ct);
                    count = BinaryPrimitives.ReadInt32BigEndian(length);
                    if (count is < 0 or > ChunkSize) throw new InvalidDataException("Invalid encrypted backup chunk.");
                    length.CopyTo(associated, 32);
                    await source.ReadExactlyAsync(cipher.AsMemory(0, count), ct);
                    await source.ReadExactlyAsync(tag, ct);
                    aes.Decrypt(nonce, cipher.AsSpan(0, count), tag, plain.AsSpan(0, count), associated);
                    await target.WriteAsync(plain.AsMemory(0, count), ct);
                }
                if (count == 0) break;
            }
            if (!encrypt && source.ReadByte() != -1) throw new InvalidDataException("Unexpected data after encrypted backup.");
        }
        catch (CryptographicException) { throw new InvalidDataException("Incorrect passphrase or damaged encrypted backup."); }
        catch (EndOfStreamException) { throw new InvalidDataException("The encrypted backup is incomplete."); }
        finally { CryptographicOperations.ZeroMemory(key); }
    }
}
