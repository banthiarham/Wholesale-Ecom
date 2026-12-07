import { ArgumentsHost, Catch, ExceptionFilter, HttpStatus, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';

/**
 * Turns database errors that are really the caller's mistake into proper 4xx answers instead of a bare
 * 500 "Internal server error": duplicates (409), unknown/in-use references (400), missing rows (404),
 * values that don't fit the column (400) and malformed queries (400).
 */
@Catch(Prisma.PrismaClientKnownRequestError, Prisma.PrismaClientValidationError)
export class PrismaExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('Database');

  catch(exception: Prisma.PrismaClientKnownRequestError | Prisma.PrismaClientValidationError, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse();
    const send = (status: number, message: string) =>
      res.status(status).json({ statusCode: status, message, error: HttpStatus[status] ?? 'Error' });

    if (exception instanceof Prisma.PrismaClientValidationError) {
      this.logger.warn(exception.message.split('\n').slice(-3).join(' ').trim());
      return send(HttpStatus.BAD_REQUEST, 'Invalid or missing value in the request.');
    }

    switch (exception.code) {
      case 'P2002': {
        const target = (exception.meta as any)?.target;
        const fields = Array.isArray(target) ? target.join(', ') : typeof target === 'string' ? target : 'value';
        return send(HttpStatus.CONFLICT, `A record with this ${fields} already exists.`);
      }
      case 'P2003':
        return send(HttpStatus.BAD_REQUEST, 'A related record was not found, or this record is still in use by another one.');
      case 'P2025':
      case 'P2001':
        return send(HttpStatus.NOT_FOUND, 'Record not found.');
      case 'P2000':
      case 'P2020':
        return send(HttpStatus.BAD_REQUEST, 'A value is too large or too long.');
      case 'P2023':
        return send(HttpStatus.BAD_REQUEST, 'Invalid identifier.');
      default:
        this.logger.error(`${exception.code}: ${exception.message}`);
        return send(HttpStatus.INTERNAL_SERVER_ERROR, 'Internal server error');
    }
  }
}
